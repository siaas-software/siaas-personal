# Run from a normal Windows x64 desktop session with Git and PowerShell 7.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$Candidate)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'This procedure uses the Windows x64 Node runtime.'
}
$git = (Get-Command git.exe -ErrorAction Stop).Source
$root = Join-Path ([IO.Path]::GetTempPath()) ('siaas-fluent-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $root
$result = Join-Path $root 'fluent-native-result.json'
Write-Host "Working directory: $root"
$originalPath = $env:PATH
$originalStrict = $env:npm_config_strict_peer_deps
$originalSourceNode = $env:SIAAS_SOURCE_NODE
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}
try {
    $archive = Join-Path $root 'node-v24.24.0-win-x64.zip'
    Invoke-WebRequest 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' -OutFile $archive
    if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc') {
        throw 'Official Node 24.24.0 archive checksum mismatch.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $root
    $runtimeDir = Join-Path $root 'node-v24.24.0-win-x64'
    $node = Join-Path $runtimeDir 'node.exe'
    $npmCli = Join-Path $runtimeDir 'node_modules/npm/bin/npm-cli.js'
    $env:PATH = "$runtimeDir;$originalPath"
    $env:npm_config_strict_peer_deps = 'true'
    $env:SIAAS_SOURCE_NODE = $node
    $revisions = [ordered]@{ baseline = '73af731f44a39e9e22aff0b52b7226c1557e3ea9'; candidate = $Candidate }
    $cache = Join-Path $root 'verified-archives'
    foreach ($label in $revisions.Keys) {
        $checkout = Join-Path $root $label
        $expected = $revisions[$label]
        Invoke-Checked $git @('init', '--quiet', $checkout)
        Invoke-Checked $git @('-C', $checkout, 'fetch', '--quiet', '--depth=1', 'https://github.com/siaas-software/siaas-personal.git', $expected)
        Invoke-Checked $git @('-C', $checkout, 'checkout', '--quiet', '--detach', 'FETCH_HEAD')
        if ((& $git -C $checkout rev-parse HEAD) -ne $expected) { throw "Unexpected source revision for $label" }
        Push-Location $checkout
        try {
            Invoke-Checked $node @((Join-Path $PSScriptRoot 'verified-ci.mjs'), $npmCli, $checkout, $cache)
            Invoke-Checked $node @('node_modules/electron/install.js', '--no')
            Invoke-Checked $node @($npmCli, 'run', 'desktop:build')
        } finally { Pop-Location }
    }
    $test = Join-Path $root 'candidate/tests/fluent-native-qualification.mjs'
    Write-Host 'Ten isolated launches follow. Keep the desktop unlocked and let the test operate the windows.'
    Invoke-Checked $node @($test, $result, (Join-Path $root 'baseline'), (Join-Path $root 'candidate'))
} finally {
    $env:PATH = $originalPath
    $env:npm_config_strict_peer_deps = $originalStrict
    $env:SIAAS_SOURCE_NODE = $originalSourceNode
    if (Test-Path -LiteralPath $result) { Write-Host "Result: $result" }
}
