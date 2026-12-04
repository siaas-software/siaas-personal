#requires -Version 7.0
param([Parameter(Mandatory)][string]$ProfileDir)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Native Windows required' }
$stage = Join-Path (Resolve-Path -LiteralPath $ProfileDir).Path 'media-staging-windows'
$clock = [Diagnostics.Stopwatch]::StartNew()
while ($clock.Elapsed.TotalSeconds -lt 100) {
    $pair = @(Get-Process -Name 'windows-media-worker','sd-cli' -ErrorAction SilentlyContinue | Where-Object {
        if (!$_.Path) { return $false }
        $dir = [IO.Directory]::GetParent($_.Path)
        $dir.Parent.FullName -eq $stage -and $dir.Name -match '^[1-9][0-9]*_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'
    })
    if ($pair.Count -gt 2) { throw 'Concurrent staged processes' }
    if ($pair.Count -eq 2 -and ($pair.ProcessName | Sort-Object -Unique).Count -eq 2 -and
        [IO.Path]::GetDirectoryName($pair[0].Path) -eq [IO.Path]::GetDirectoryName($pair[1].Path)) {
        foreach ($p in $pair) { [void]$p.Handle }
        $backend = $pair | Where-Object ProcessName -eq 'sd-cli'
        $rows = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -Filter ("Name LIKE 'pid_" + $backend.Id + "_%'") -OperationTimeoutSec 2 | Where-Object {
            $_.Name -match ('^pid_' + $backend.Id + '_luid_0x[0-9a-f]+_0x[0-9a-f]+_phys_[0-9]+$') -and
            ([uint64]$_.DedicatedUsage -gt 0 -or [uint64]$_.SharedUsage -gt 0)
        })
        if ($rows.Count -gt 1) { throw 'Ambiguous GPU attribution' }
        if ($rows.Count -eq 1 -and !@($pair | Where-Object HasExited).Count) {
            [Console]::WriteLine((@{event='live';pids=@($pair.Id);instance=$rows[0].Name;utc=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json -Compress))
            foreach ($p in $pair) {
                if (!$p.WaitForExit(90000)) { throw 'Scoped process still live' }
                [Console]::WriteLine((@{event='exit';pid=$p.Id;utc=$p.ExitTime.ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress))
            }
            exit 0
        }
    }
    Start-Sleep -Milliseconds 75
}
throw 'No simultaneous scoped process and GPU observation'
