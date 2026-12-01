#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ProfileDir,
    [ValidateRange(1,600)][int]$TimeoutSeconds = 180,
    [ValidateRange(100,2000)][int]$IntervalMilliseconds = 250
)
$ErrorActionPreference = 'Stop'
try {
    if (!$IsWindows -or ![IO.Path]::IsPathFullyQualified($ProfileDir)) { throw 'A native Windows session and absolute profile path are required.' }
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
                $active = $true
                if ($proc.ProcessName -eq 'windows-media-worker') { $helperSeen = $true; continue }
                $backendSeen = $true
                try {
                    $rows = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -Filter ("Name LIKE 'pid_" + $proc.Id + "_%'") -OperationTimeoutSec 2
                    foreach ($row in $rows) {
                        if ($row.Name -notmatch ('^pid_' + $proc.Id + '_luid_[A-Za-z0-9_]+$') -or $null -eq $row.DedicatedUsage -or $null -eq $row.SharedUsage) { continue }
                        $writer.WriteLine(('{0},{1},{2},{3},{4},{5},{6}' -f [datetime]::UtcNow.ToString('o'),$proc.Id,$row.Name,[uint64]$row.DedicatedUsage,[uint64]$row.SharedUsage,$proc.PrivateMemorySize64,$proc.PeakWorkingSet64))
                        $writer.Flush()
                        $valid++
                    }
                } catch [Microsoft.Management.Infrastructure.CimException] { $counterErrors++ }
            }
            if (($helperSeen -or $backendSeen) -and !$active) { $finished = $true; break }
            Start-Sleep -Milliseconds $IntervalMilliseconds
        }
    } finally { $writer.Dispose() }
    Write-Output "Helper observed=$helperSeen; backend observed=$backendSeen; exit observed=$finished; valid GPU rows=$valid; counter errors=$counterErrors; CSV=$csv"
    if (!$finished -or !$backendSeen -or !$valid) { exit 2 }
    exit 0
} catch {
    Write-Error -ErrorAction Continue $_
    exit 1
}
