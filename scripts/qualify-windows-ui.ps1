#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EvidenceDir,
    [switch]$UiRetest,
    [switch]$CorrectiveRetest,
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Native Windows x64 required.' }
if (![IO.Path]::IsPathFullyQualified($EvidenceDir) -or (Test-Path -LiteralPath $EvidenceDir)) { throw 'Supply a new absolute evidence directory.' }
if ($CorrectiveRetest -and !$UiRetest) { throw 'Corrective retest requires -UiRetest.' }
$root = Split-Path $PSScriptRoot
New-Item -ItemType Directory -Path $EvidenceDir | Out-Null
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('siaas-ui-' + [guid]::NewGuid()))
$keys = @('PATH','TEMP','TMP','GOTOOLCHAIN','CGO_ENABLED','GOOS','GOARCH','GOFLAGS','GO111MODULE','CHROMIUM_EXECUTABLE_PATH','PLAYWRIGHT_BROWSERS_PATH','SIAAS_HEADLESS','NEXT_TELEMETRY_DISABLED','SIAAS_TEST_INSTALL_HELPER')
$previous = @{}
foreach ($key in $keys) { $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
function Invoke-Checked([string]$Name,[string]$Exe,[string[]]$Arguments) {
    & $Exe @Arguments 2>&1 | Tee-Object -FilePath (Join-Path $EvidenceDir "$Name.log")
    $code = $LASTEXITCODE
    "$Name exit=$code" | Add-Content (Join-Path $EvidenceDir 'results.txt')
    if ($code -ne 0) { throw "$Name failed with exit $code. Preserve evidence and stop." }
}
function Get-VerifiedArchive([string]$Url,[string]$Path,[string]$Digest) {
    if (!(Test-Path -LiteralPath $Path)) { Invoke-WebRequest $Url -OutFile $Path }
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ine $Digest) { throw "Archive checksum mismatch: $Path" }
}
Push-Location $root
try {
    $env:TEMP = $work.FullName
    $env:TMP = $work.FullName
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $nodeVersion = (Get-Content -Raw runtime.json | ConvertFrom-Json).nodeVersion
    if ($nodeVersion -ne '24.24.0') { throw 'Unexpected candidate runtime pin.' }
    $nodeArchive = "node-v$nodeVersion-win-x64.zip"
    $sums = (Invoke-WebRequest "https://nodejs.org/dist/v$nodeVersion/SHASUMS256.txt").Content
    $nodeHash = (($sums -split "`n" | Where-Object { $_.Trim().EndsWith(" $nodeArchive") }) -split '\s+')[0]
    if ($nodeHash -notmatch '^[a-f0-9]{64}$') { throw 'Missing official Node checksum.' }
    $nodeZip = Join-Path $CacheDir $nodeArchive
    Get-VerifiedArchive "https://nodejs.org/dist/v$nodeVersion/$nodeArchive" $nodeZip $nodeHash
    Expand-Archive -LiteralPath $nodeZip -DestinationPath $work.FullName
    $nodeHome = Join-Path $work.FullName "node-v$nodeVersion-win-x64"
    $node = Join-Path $nodeHome 'node.exe'
    $npm = Join-Path $nodeHome 'node_modules/npm/bin/npm-cli.js'
    $env:PATH = "$nodeHome;$env:PATH"
    if ((& $node -p 'process.versions.node') -ne $nodeVersion) { throw 'Node runtime differs.' }
    & $node --version | Set-Content (Join-Path $EvidenceDir 'versions.txt')
    if ((& $node $npm --version) -ne '11.21.3') { throw 'npm version differs.' }
    & $node $npm --version | Add-Content (Join-Path $EvidenceDir 'versions.txt')
    $PSVersionTable.PSVersion.ToString() | Add-Content (Join-Path $EvidenceDir 'versions.txt')
    Invoke-Checked 'dependencies' $node @((Join-Path $PSScriptRoot 'verified-ci.mjs'),$npm,$root,(Join-Path $CacheDir 'verified-archives'))
    Invoke-Checked 'electron-install' $node @('node_modules/electron/install.js')
    Invoke-Checked 'desktop-build' $node @($npm,'run','desktop:build')
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $CacheDir 'playwright'
    $env:CHROMIUM_EXECUTABLE_PATH = $null
    $env:SIAAS_HEADLESS = $null
    Invoke-Checked 'chromium-install' $node @('node_modules/playwright/cli.js','install','chromium')
    Copy-Item node_modules/playwright-core/browsers.json (Join-Path $EvidenceDir 'browser-pins.json')
    $uiFailures = @()
    try { Invoke-Checked 'approval-ui' $node @('--import','tsx','tests/project-chat-api.mjs','--ui') } catch { $uiFailures += $_.Exception.Message }
    try { Invoke-Checked 'electron-ui' $node @('tests/actions-ui.mjs') } catch { $uiFailures += $_.Exception.Message }
    if ($CorrectiveRetest) {
        # Fixture-only tests: no backend/model acquisition or inference.
        try { Invoke-Checked 'corrective-fixtures' $node @('--import','tsx','--test','tests/chat-failure.test.ts','tests/ollama-extraction.test.cjs','tests/installer.test.cjs') } catch { $uiFailures += $_.Exception.Message }
        try { Invoke-Checked 'distribution' $node @($npm,'run','test:distribution') } catch { $uiFailures += $_.Exception.Message }
        try {
            Invoke-Checked 'desktop-prepare' $node @($npm,'run','desktop:prepare')
            Invoke-Checked 'windows-package' $node @('scripts/package-desktop.mjs','--dir')
            Invoke-Checked 'packaged-dependencies' $node @('tests/packaged-dependencies.mjs','dist/win-unpacked/resources')
            $env:SIAAS_TEST_INSTALL_HELPER = Join-Path $root 'dist/win-unpacked/resources/helpers/install-ollama.cjs'
            Invoke-Checked 'bundled-extraction' $node @('--test','tests/ollama-extraction.test.cjs')
        } catch { $uiFailures += $_.Exception.Message }
    }
    if ($uiFailures.Count) {
        'AUTOMATED UI INCOMPLETE/FAIL.' | Set-Content (Join-Path $EvidenceDir 'gate.txt')
        throw ($uiFailures -join [Environment]::NewLine)
    }
    'AUTOMATED UI PASS (and requested corrective stages PASS). Manual accessibility review and evidence review remain required.' | Set-Content (Join-Path $EvidenceDir 'gate.txt')
} finally {
    if (Test-Path test-results/rc7-ui) { Copy-Item test-results/rc7-ui (Join-Path $EvidenceDir 'rc7-ui') -Recurse -Force }
    if (Test-Path test-results/actions) { Copy-Item test-results/actions (Join-Path $EvidenceDir 'actions') -Recurse -Force }
    Pop-Location
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
}
