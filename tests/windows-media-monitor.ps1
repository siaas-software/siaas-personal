# Run in a native PowerShell 7 session from the repository root.
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Windows is required' }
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
} finally { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
