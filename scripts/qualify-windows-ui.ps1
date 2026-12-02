#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EvidenceDir,
    [switch]$UiRetest,
    [switch]$CorrectiveRetest,
    [string]$VerifiedWorkerPath,
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Native Windows x64 required.' }
if (![IO.Path]::IsPathFullyQualified($EvidenceDir) -or (Test-Path -LiteralPath $EvidenceDir)) { throw 'Supply a new absolute evidence directory.' }
if ($UiRetest -and (!$VerifiedWorkerPath -or !(Test-Path -LiteralPath $VerifiedWorkerPath -PathType Leaf))) { throw 'UI retest requires the previously qualified worker file.' }
if ($CorrectiveRetest -and !$UiRetest) { throw 'Corrective retest requires -UiRetest and the verified worker.' }
$root = Split-Path $PSScriptRoot
New-Item -ItemType Directory -Path $EvidenceDir | Out-Null
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('siaas-ui-' + [guid]::NewGuid()))
$keys = @('PATH','TEMP','TMP','GOTOOLCHAIN','CGO_ENABLED','GOOS','GOARCH','GOFLAGS','GO111MODULE','CHROMIUM_EXECUTABLE_PATH','PLAYWRIGHT_BROWSERS_PATH','SIAAS_HEADLESS','SIAAS_RC7_WORKER_SHA256','SIAAS_RC7_VK_DRIVER_VERSION','SIAAS_RC7_VULKAN_QUALIFICATION','NEXT_TELEMETRY_DISABLED','SIAAS_TEST_INSTALL_HELPER')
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
    if ($nodeVersion -ne '24.22.0') { throw 'Unexpected candidate runtime pin.' }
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
    if ((& $node $npm --version) -ne '11.19.1') { throw 'npm version differs.' }
    & $node $npm --version | Add-Content (Join-Path $EvidenceDir 'versions.txt')
    $PSVersionTable.PSVersion.ToString() | Add-Content (Join-Path $EvidenceDir 'versions.txt')
    if (!$UiRetest) {
    $go = (Get-Command go.exe -ErrorAction SilentlyContinue).Source
    if (!$go -or (& $go version) -ne 'go version go1.25.6 windows/amd64') {
        $release = Invoke-RestMethod 'https://go.dev/dl/?mode=json&include=all'
        $file = @($release | Where-Object version -eq 'go1.25.6').files | Where-Object filename -eq 'go1.25.6.windows-amd64.zip'
        if (!$file -or $file.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Missing official Go checksum.' }
        $goZip = Join-Path $CacheDir $file.filename
        Get-VerifiedArchive "https://go.dev/dl/$($file.filename)" $goZip $file.sha256
        Expand-Archive -LiteralPath $goZip -DestinationPath $work.FullName
        $go = Join-Path $work.FullName 'go/bin/go.exe'
    }
    if ((& $go version) -ne 'go version go1.25.6 windows/amd64') { throw 'Go version differs.' }
    & $go version | Add-Content (Join-Path $EvidenceDir 'versions.txt')
    }
    Invoke-Checked 'dependencies' $node @($npm,'ci')
    Invoke-Checked 'electron-install' $node @('node_modules/electron/install.js')
    Invoke-Checked 'desktop-build' $node @($npm,'run','desktop:build')
    if (!$UiRetest) {
    $env:CGO_ENABLED='0'; $env:GOTOOLCHAIN='local'; $env:GO111MODULE='on'
    $env:GOOS='windows'; $env:GOARCH='amd64'; $env:GOFLAGS=''
    $helper = Join-Path $root '.next/standalone/scripts/windows-media-worker.exe'
    $second = Join-Path $work.FullName 'worker-second.exe'
    Push-Location scripts/windows-media-worker
    try {
        Invoke-Checked 'native-worker-tests' $go @('test','-count=1','-timeout','60s','-v','.')
        Invoke-Checked 'worker-build' $go @('build','-buildvcs=false','-trimpath','-ldflags=-s -w -buildid=','-o',$helper,'.')
        Invoke-Checked 'worker-rebuild' $go @('build','-a','-buildvcs=false','-trimpath','-ldflags=-s -w -buildid=','-o',$second,'.')
    } finally { Pop-Location }
    } else {
        $helper = Join-Path $root '.next/standalone/scripts/windows-media-worker.exe'
        Copy-Item -LiteralPath $VerifiedWorkerPath -Destination $helper
        $second = $VerifiedWorkerPath
    }
    $expected='4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea'
    foreach ($file in @($helper,$second)) {
        $hash=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash $file" | Add-Content (Join-Path $EvidenceDir 'worker-sha256.txt')
        if ($hash -cne $expected) { throw 'Worker digest differs.' }
    }
    if (!$UiRetest) { Invoke-Checked 'monitor-tests' (Get-Process -Id $PID).Path @('-NoProfile','-File','tests/windows-media-monitor.ps1') }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $CacheDir 'playwright'
    $env:CHROMIUM_EXECUTABLE_PATH = $null
    $env:SIAAS_HEADLESS = $null
    Invoke-Checked 'chromium-install' $node @('node_modules/playwright/cli.js','install','chromium')
    Copy-Item node_modules/playwright-core/browsers.json (Join-Path $EvidenceDir 'browser-pins.json')
    # Expose Windows settings with a verified helper. Fresh fixture profiles have
    # no installed backend/model and the UI asserts generation stays disabled.
    $env:SIAAS_RC7_WORKER_SHA256=$expected
    $env:SIAAS_RC7_VK_DRIVER_VERSION='1659737'
    $env:SIAAS_RC7_VULKAN_QUALIFICATION='1'
    $uiFailures = @()
    try { Invoke-Checked 'approval-media-ui' $node @('--import','tsx','tests/project-chat-api.mjs','--ui','--media-ui') } catch { $uiFailures += $_.Exception.Message }
    try { Invoke-Checked 'electron-ui' $node @('tests/actions-ui.mjs') } catch { $uiFailures += $_.Exception.Message }
    if ($CorrectiveRetest) {
        # Fixture-only tests: no backend/model acquisition or inference.
        try { Invoke-Checked 'corrective-fixtures' $node @('--import','tsx','--test','tests/media-revocation.test.ts','tests/media-diagnostics.test.ts','tests/chat-failure.test.ts','tests/ollama-extraction.test.cjs','tests/installer.test.cjs') } catch { $uiFailures += $_.Exception.Message }
        try { Invoke-Checked 'distribution' $node @($npm,'run','test:distribution') } catch { $uiFailures += $_.Exception.Message }
        try {
            Invoke-Checked 'desktop-prepare' $node @($npm,'run','desktop:prepare')
            Invoke-Checked 'windows-package' $node @('node_modules/electron-builder/cli.js','--config','electron-builder.cjs','--win','--dir','--publish','never')
            Invoke-Checked 'packaged-dependencies' $node @('tests/packaged-dependencies.mjs','dist/win-unpacked/resources')
            $env:SIAAS_TEST_INSTALL_HELPER = Join-Path $root 'dist/win-unpacked/resources/helpers/install-ollama.cjs'
            Invoke-Checked 'bundled-extraction' $node @('--test','tests/ollama-extraction.test.cjs')
        } catch { $uiFailures += $_.Exception.Message }
    }
    if ($uiFailures.Count) {
        'AUTOMATED UI INCOMPLETE/FAIL. GPU inference remains unauthorized.' | Set-Content (Join-Path $EvidenceDir 'gate.txt')
        throw ($uiFailures -join [Environment]::NewLine)
    }
    'AUTOMATED UI PASS (and requested corrective stages PASS). Manual accessibility review and evidence review remain required. GPU inference remains unauthorized.' | Set-Content (Join-Path $EvidenceDir 'gate.txt')
} finally {
    if (Test-Path test-results/rc7-ui) { Copy-Item test-results/rc7-ui (Join-Path $EvidenceDir 'rc7-ui') -Recurse -Force }
    if (Test-Path test-results/actions) { Copy-Item test-results/actions (Join-Path $EvidenceDir 'actions') -Recurse -Force }
    Pop-Location
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
}
