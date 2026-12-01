# Run in a native PowerShell 7 session from the repository root.
$ErrorActionPreference = 'Stop'
$dir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
try {
    $monitor = (Resolve-Path (Join-Path $PSScriptRoot '../scripts/monitor-windows-media.ps1')).Path
    $pwsh = (Get-Process -Id $PID).Path
    $profileDir = New-Item -ItemType Directory -Path (Join-Path $dir.FullName 'profile')
    # No app or model is launched. The filename marks a disposable monitor fixture.
    New-Item -ItemType File -Path (Join-Path $profileDir.FullName 'siaas.sqlite') | Out-Null
    $PSNativeCommandUseErrorActionPreference = $false
    & $pwsh -NoProfile -File $monitor -ProfileDir 'relative-path' 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 1) { throw 'Invalid input should exit 1' }
    if ($IsWindows) {
    foreach ($attempt in 1..2) {
        $summary = & $pwsh -NoProfile -File $monitor -ProfileDir $profileDir.FullName -TimeoutSeconds 1
        if ($LASTEXITCODE -ne 2 -or "$summary" -notmatch 'backend observed=False; exit observed=False; valid GPU rows=0') { throw 'Empty observation must exit 2 with zero samples' }
    }
    $csv = @(Get-ChildItem -LiteralPath $dir.FullName -Filter 'gpu-samples-*.csv' -File)
    if ($csv.Count -ne 2) { throw 'Each attempt requires a distinct file' }
    foreach ($file in $csv) {
        if (@(Import-Csv -LiteralPath $file.FullName).Count) { throw 'A header-only run contains a false sample' }
    }
    Write-Output 'PASS invalid input, no observed process, zero samples and independent CSV files.'
    }
    # Run the production sampling loop independently of GPU/driver availability.
    # These are deterministic counter-source regressions, not native GPU evidence.
    & {
        . $monitor -ProfileDir $profileDir.FullName
        $job = Join-Path (Join-Path $ProfileDir 'media-staging-windows') '306_02aabecd-0505-47ed-ae43-486e0fd39651'
        function Get-Process {
            if ($script:poll++ -gt 0) { return }
            if ($script:scenario -eq 'empty') { return }
            [pscustomobject]@{ProcessName='windows-media-worker'; Path=(Join-Path $script:jobPath 'windows-media-worker.exe')}
            [pscustomobject]@{ProcessName='sd-cli'; Id=303; Path=(Join-Path $script:jobPath 'sd-cli.exe'); PrivateMemorySize64=42; PeakWorkingSet64=84}
        }
        function Get-CimInstance {
            if ($script:scenario -eq 'missing') { return }
            [pscustomobject]@{Name='pid_303_luid_0x0000_0x0001_phys_0'; DedicatedUsage=0; SharedUsage=24}
        }
        $script:jobPath=$job
        $files = @()
        foreach ($script:scenario in 'valid','missing','empty') {
            $script:poll=0
            $r=Measure-StagedMedia $ProfileDir 1 100
            if ($r.complete -ne ($script:scenario -eq 'valid')) { throw "Incorrect completion for $script:scenario" }
            $rows = @(Import-Csv -LiteralPath $r.csv)
            if ($rows.Count -ne $r.valid -or $rows.Count -ne [int]($script:scenario -eq 'valid')) { throw 'Incorrect valid sample count' }
            if ($files -contains $r.csv) { throw 'Reused output filename' }
            $files += $r.csv
        }
        Write-Output 'PASS sampling loop with valid, missing and unobserved counter sources.'
    }
} finally { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
