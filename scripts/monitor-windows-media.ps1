#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$ProfileDir,
    [ValidateRange(1,600)][int]$TimeoutSeconds = 180,
    [ValidateRange(100,2000)][int]$IntervalMilliseconds = 250
)
$ErrorActionPreference = 'Stop'
function Measure-StagedMedia([string]$ProfileDir, [int]$TimeoutSeconds, [int]$IntervalMilliseconds) {
    if (![IO.Path]::IsPathFullyQualified($ProfileDir)) { throw 'An absolute profile path is required.' }
    $profileItem = Get-Item -LiteralPath $ProfileDir
    if (!$profileItem.PSIsContainer -or !(Test-Path -LiteralPath (Join-Path $profileItem.FullName 'siaas.sqlite') -PathType Leaf)) { throw 'Expected an initialized SIAAS profile.' }
    $stage = Join-Path $profileItem.FullName 'media-staging-windows'
    $csv = Join-Path $profileItem.Parent.FullName ("gpu-samples-" + [guid]::NewGuid() + ".csv")
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $helperSeen = $false
    $backendSeen = $false
    $finished = $false
    $valid = 0
    $counterErrors = 0
    $incomplete = 0
    $job = $null
    # Reserve a distinct file even for an empty observation, and count only actual rows.
    $writer = [IO.StreamWriter]::new([IO.File]::Open($csv,'CreateNew','Write','Read'))
    try {
        $writer.WriteLine('utc,pid,instance,dedicatedBytes,sharedBytes,privateBytes,peakWorkingSetBytes')
        $writer.Flush()
        while ($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
            $active = $false
            foreach ($proc in @(Get-Process -Name 'windows-media-worker','sd-cli' -ErrorAction SilentlyContinue)) {
                $exe = $proc.Path
                if (!$exe) { continue }
                $jobDir = [IO.Path]::GetDirectoryName($exe)
                if ([IO.Path]::GetDirectoryName($jobDir) -ne $stage) { continue }
                $stageName = [IO.Path]::GetFileName($jobDir)
                if ($stageName -notmatch '^[1-9][0-9]*_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') { continue }
                if ($job -and $job -ne $stageName) { throw 'Multiple staged jobs observed.' }
                $job = $stageName
                $active = $true
                if ($proc.ProcessName -eq 'windows-media-worker') { $helperSeen = $true; continue }
                $backendSeen = $true
                try {
                    $before = $valid
                    $rows = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -Filter ("Name LIKE 'pid_" + $proc.Id + "_%'") -OperationTimeoutSec 2
                    foreach ($row in $rows) {
                        if ($row.Name -notmatch ('^pid_' + $proc.Id + '_luid_0x[0-9a-f]+_0x[0-9a-f]+_phys_[0-9]+$')) { continue }
                        [uint64]$dedicated = 0
                        [uint64]$shared = 0
                        if (![uint64]::TryParse([string]$row.DedicatedUsage, [ref]$dedicated) -or
                            ![uint64]::TryParse([string]$row.SharedUsage, [ref]$shared) -or
                            $null -eq $proc.PrivateMemorySize64 -or $null -eq $proc.PeakWorkingSet64) {
                            $incomplete++
                            continue
                        }
                        $writer.WriteLine(('{0},{1},{2},{3},{4},{5},{6}' -f [datetime]::UtcNow.ToString('o'),$proc.Id,$row.Name,$dedicated,$shared,$proc.PrivateMemorySize64,$proc.PeakWorkingSet64))
                        $writer.Flush()
                        $valid++
                    }
                    if ($valid -eq $before) { $incomplete++ }
                } catch [Microsoft.Management.Infrastructure.CimException] { $counterErrors++ }
            }
            if (($helperSeen -or $backendSeen) -and !$active) { $finished = $true; break }
            Start-Sleep -Milliseconds $IntervalMilliseconds
        }
    } finally { $writer.Dispose() }
    return [pscustomobject]@{
        helperSeen=$helperSeen; backendSeen=$backendSeen; finished=$finished; valid=$valid
        counterErrors=$counterErrors; incomplete=$incomplete; csv=$csv
        complete=($finished -and $helperSeen -and $backendSeen -and $valid -gt 0 -and !$counterErrors -and !$incomplete)
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        if (!$IsWindows) { throw 'A native Windows session is required.' }
        $r = Measure-StagedMedia $ProfileDir $TimeoutSeconds $IntervalMilliseconds
        Write-Output "Helper observed=$($r.helperSeen); backend observed=$($r.backendSeen); exit observed=$($r.finished); valid GPU rows=$($r.valid); counter errors=$($r.counterErrors); incomplete samples=$($r.incomplete); CSV=$($r.csv)"
        if (!$r.complete) { exit 2 }
        exit 0
    } catch {
        Write-Error -ErrorAction Continue $_
        exit 1
    }
}
