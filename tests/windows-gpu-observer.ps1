#requires -Version 7.4
param([Parameter(Mandatory)][string]$ProfileDir,[switch]$Independent)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Native Windows required' }
. (Join-Path $PSScriptRoot 'rc7-observer/pdh.ps1')
$luid = $env:SIAAS_RC7_ADAPTER_LUID
if ($luid -notmatch '^[0-9a-f]{8}_[0-9a-f]{8}$') { throw 'Expected an enrolled DXGI adapter LUID' }
$stage = Join-Path (Resolve-Path -LiteralPath $ProfileDir).Path 'media-staging-windows'
$csv = Join-Path (Split-Path -Parent $ProfileDir) 'gpu-samples-pdh.csv'
$clock = [Diagnostics.Stopwatch]::StartNew()
$paths = $null
$warm = $false
while (!$warm -and $clock.Elapsed.TotalSeconds -lt 20) {
    try {
        if (!$paths) { $paths = @(Get-GpuCounterPaths) }
        $null = Read-GpuMemory $paths
        $warm = $true
    }
    catch { [Console]::Error.WriteLine("PDH warm-up: $_"); Start-Sleep -Milliseconds 150 }
}
if (!$warm) { throw 'PDH warm-up failed' }
function Emit($event) { [Console]::WriteLine(($event | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
if ($Independent) {
    $file = [IO.StreamWriter]::new([IO.File]::Open($csv,'CreateNew','Write','ReadWrite'))
    $file.AutoFlush = $true
    $file.WriteLine('utc,pid,instance,dedicatedBytes,sharedBytes,privateBytes,peakWorkingSetBytes')
}
Emit @{event='ready'}
$clock.Restart()
try {
    while ($clock.Elapsed.TotalSeconds -lt 100) {
        $pair = @(Get-Process -Name 'windows-media-worker','sd-cli' -ErrorAction SilentlyContinue | Where-Object {
            if (!$_.Path) { return $false }
            $dir = [IO.Directory]::GetParent($_.Path)
            $dir.Parent -and $dir.Parent.FullName -eq $stage -and $dir.Name -match '^[1-9][0-9]*_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'
        })
        try {
            if ($pair.Count -gt 2) { throw 'Concurrent staged processes' }
            if ($pair.Count -ne 2) { Start-Sleep -Milliseconds 75; continue }
            if (@($pair.ProcessName | Sort-Object -Unique).Count -ne 2 -or
                [IO.Path]::GetDirectoryName($pair[0].Path) -ne [IO.Path]::GetDirectoryName($pair[1].Path)) { throw 'Ambiguous process pair' }
            foreach ($p in $pair) { [void]$p.Handle }
            $backend = $pair | Where-Object ProcessName -eq 'sd-cli'
            $row = Read-UsableGpuRow $paths $backend.Id $luid
            if (!$row -or @($pair | Where-Object HasExited).Count) { Start-Sleep -Milliseconds 75; continue }
            $utc = [datetime]::UtcNow.ToString('o')
            if ($Independent) {
                $file.WriteLine(('{0},{1},{2},{3},{4},{5},{6}' -f $utc,$backend.Id,$row.instance,$row.dedicatedBytes,$row.sharedBytes,$backend.PrivateMemorySize64,$backend.PeakWorkingSet64))
            } else {
                # Both samplers must have seen the same live backend before intervention.
                if (!(Test-Path -LiteralPath $csv) -or !@(Import-Csv -LiteralPath $csv | Where-Object {
                    $_.pid -eq $backend.Id -and $_.instance -eq $row.instance -and
                    ([uint64]$_.sharedBytes -or [uint64]$_.dedicatedBytes) -and
                    [datetimeoffset]::Parse($_.utc).UtcDateTime -ge $backend.StartTime.ToUniversalTime()
                }).Count) { continue }
            }
            if (@($pair | Where-Object HasExited).Count) { throw 'Pair exited before live receipt' }
            Emit @{event='live';pids=@($pair.Id);instance=$row.instance;utc=$utc}
            $exitClock = [Diagnostics.Stopwatch]::StartNew()
            if ($Independent) {
                while (!$backend.HasExited -and $exitClock.Elapsed.TotalSeconds -lt 90) {
                    $sample = Read-UsableGpuRow $paths $backend.Id $luid
                    if ($sample -and !$backend.HasExited) {
                        if ($sample.instance -ine $row.instance) { throw 'Backend adapter instance changed' }
                        $file.WriteLine(('{0},{1},{2},{3},{4},{5},{6}' -f [datetime]::UtcNow.ToString('o'),$backend.Id,$sample.instance,$sample.dedicatedBytes,$sample.sharedBytes,$backend.PrivateMemorySize64,$backend.PeakWorkingSet64))
                    }
                    Start-Sleep -Milliseconds 75
                }
            }
            foreach ($p in $pair) {
                if (!$p.WaitForExit([int][Math]::Max(0,90000-$exitClock.ElapsedMilliseconds))) { throw 'Scoped process still live' }
                Emit @{event='exit';pid=$p.Id;utc=$p.ExitTime.ToUniversalTime().ToString('o')}
            }
            return
        } finally { foreach ($p in $pair) { $p.Dispose() } }
    }
    throw 'No simultaneous scoped process and GPU observation before deadline'
} finally { if ($Independent) { $file.Dispose() } }
