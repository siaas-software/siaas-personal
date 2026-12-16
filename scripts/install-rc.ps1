$ErrorActionPreference = 'Stop'
function Assert-SiaasPolicy {
    param([string]$Effective)
    if ($Effective -notin @('RemoteSigned','Unrestricted','Bypass')) {
        throw "The unsigned RC7.2 scripts cannot run under $Effective. Check Get-ExecutionPolicy -List in PowerShell 7 and Windows PowerShell. Use an approved environment or contact your administrator. Do not change policy."
    }
}
function Get-SiaasArchive {
    param($Destination, $Url, $Expected)
    $file = Join-Path $cache ([IO.Path]::GetFileName($Destination))
    if (Test-Path -LiteralPath $file) {
        $item = Get-Item -Force -LiteralPath $file
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe cached archive. Preserve the installation for review.' }
        if (($item.Length -le 500000000) -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ceq $Expected) {
            [IO.File]::Copy($file, $Destination)
            Write-Host "Rechecking cached $($item.Name)"
            return
        }
        throw 'Cached archive integrity failure. Preserve files for review.'
    }
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Destination -TimeoutSec 180
}
if ($env:SIAAS_RELEASE_TAG -cne 'v1.1.0-rc.7.2') { throw 'Set SIAAS_RELEASE_TAG to v1.1.0-rc.7.2.' }
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or ![Environment]::Is64BitProcess) { throw 'RC7.2 requires Windows x64 and 64-bit PowerShell.' }
$nativeArch = Get-ItemPropertyValue -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment' -Name PROCESSOR_ARCHITECTURE
if ($nativeArch -ne 'AMD64') { throw 'RC7.2 requires Windows x64.' }
Assert-SiaasPolicy (Get-ExecutionPolicy)
$supervisor = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$effective = & $supervisor -NoLogo -NoProfile -NonInteractive -Command 'Get-ExecutionPolicy'
if ($LASTEXITCODE -ne 0) { throw 'Cannot determine Windows PowerShell execution policy. Stop for review.' }
Assert-SiaasPolicy $effective
$arch = 'x64'
$stage = $null
$oldOptions = $env:NODE_OPTIONS
$oldNodePath = $env:NODE_PATH
$oldInstallDir = $env:SIAAS_INSTALL_DIR
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Write-Host 'Checking the explicitly selected SIAAS Personal release candidate...'
    try {
        $all = Invoke-RestMethod -Uri "https://github.com/siaas-software/siaas-personal/releases/download/$env:SIAAS_RELEASE_TAG/rc-manifests.json" -TimeoutSec 30
        $keys = @($all.PSObject.Properties.Name)
        if ($keys.Count -ne 2 -or $keys -cnotcontains 'win32-x64' -or $keys -cnotcontains 'linux-x64') { throw 'Invalid RC7.2 platform list.' }
        $m = $all."win32-$arch"
        if ($m.version -cne $env:SIAAS_RELEASE_TAG.Substring(1)) { throw 'Release tag mismatch.' }
    }
    catch { throw 'No downloadable public release is available, or the network is unavailable. Verify the requested prerelease tag and retry.' }
    $semver = '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$'
    if ($m.schemaVersion -ne 1 -or $m.platform -cne 'win32' -or $m.arch -cne $arch -or $m.version -cne $env:SIAAS_RELEASE_TAG.Substring(1) -or $m.runtime.version -notmatch $semver -or [int]($m.runtime.version.Split('.')[0]) -lt 24) { throw 'Invalid or incompatible download manifest.' }
    $name = "SIAAS-Personal-$($m.version)-source.zip"
    $sourceUrl = "https://github.com/siaas-software/siaas-personal/releases/download/v$($m.version)/$name"
    $nodeName = "node-v$($m.runtime.version)-win-$arch.zip"
    $nodeUrl = "https://nodejs.org/dist/v$($m.runtime.version)/$nodeName"
    if ($m.name -cne $name -or $m.downloadUrl -cne $sourceUrl -or $m.runtime.name -cne $nodeName -or $m.runtime.url -cne $nodeUrl -or $m.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $m.runtime.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $m.size -lt 1 -or $m.size -gt 500000000 -or [math]::Floor($m.size) -ne $m.size) { throw 'Invalid asset URL or integrity metadata.' }
    if ($m.version -cne '1.1.0-rc.7.2' -or $m.runtime.version -cne '24.24.0' -or $env:SIAAS_INSTALL_DIR -or $env:SIAAS_DATA_DIR) { throw 'RC7.2 requires its pinned runtime and no path overrides.' }
    $homeDir = [Environment]::GetFolderPath('UserProfile')
    $root = Join-Path $homeDir '.siaas-personal-1.1.0-rc.7.2'
    for ($parent = Get-Item -Force -LiteralPath $homeDir; $parent; $parent = $parent.Parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse points are unsupported.' }
    }
    $cache = Join-Path $root '.downloads'
    foreach ($directory in @($root,$cache)) {
        if (Test-Path -LiteralPath $directory) {
            $entry = Get-Item -Force -LiteralPath $directory
            if (!$entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe RC7.2 path. Preserve existing files.' }
        }
    }
    if ((Test-Path -LiteralPath $root) -and !(Test-Path -LiteralPath (Join-Path $root '.install.json') -PathType Leaf)) { throw 'Unrecognized RC7.2 installation. Preserve existing files for review.' }
    $stage = Join-Path ([IO.Path]::GetTempPath()) ('siaas-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $stage | Out-Null
    $sourceZip = Join-Path $stage 'source.zip'
    $nodeZip = Join-Path $stage 'node.zip'
    Write-Host "Downloading and verifying application source and Node.js $($m.runtime.version)..."
    Get-SiaasArchive $sourceZip $sourceUrl $m.sha256
    if ((Get-FileHash $sourceZip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $m.sha256 -or (Get-Item $sourceZip).Length -ne $m.size) { throw 'Application archive integrity verification failed.' }
    Get-SiaasArchive $nodeZip $nodeUrl $m.runtime.sha256
    $checksums = (Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$($m.runtime.version)/SHASUMS256.txt" -TimeoutSec 30).Content
    $checksum = @($checksums -split "`n" | Where-Object { ($_ -split '\s+')[1] -ceq $nodeName })
    if ($checksum.Count -ne 1 -or ($checksum[0] -split '\s+')[0] -cne $m.runtime.sha256 -or (Get-FileHash $nodeZip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $m.runtime.sha256) { throw 'Runtime integrity verification failed.' }
    Expand-Archive -LiteralPath $nodeZip -DestinationPath $stage
    $extracted = Join-Path $stage ([IO.Path]::GetFileNameWithoutExtension($nodeName))
    $env:NODE_OPTIONS = $null; $env:NODE_PATH = $null
    if ((& (Join-Path $extracted 'node.exe') --version) -cne "v$($m.runtime.version)" -or $LASTEXITCODE -ne 0) { throw 'The runtime is incompatible with this computer.' }
    $node = Join-Path $extracted 'node.exe'
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [IO.File]::WriteAllText((Join-Path $stage 'manifest.json'), ($m | ConvertTo-Json -Depth 10), $utf8)
    Expand-Archive -LiteralPath $sourceZip -DestinationPath (Join-Path $stage 'source')
    $env:SIAAS_INSTALL_DIR = $root
    & $node (Join-Path $stage 'source/scripts/source-manager.mjs') install --prepared $stage --manifest (Join-Path $stage 'manifest.json')
    if ($LASTEXITCODE -ne 0) { throw 'Installation stopped. Preserve the directory and logs. After an interruption or lock, close programs using the folder and rerun this same verified installer. For validation or policy errors stop for review.' }
} catch {
    Write-Host ('SIAAS: ' + $_.Exception.Message) -ForegroundColor Red
    $global:LASTEXITCODE = 1
    throw
} finally {
    $env:NODE_OPTIONS = $oldOptions; $env:NODE_PATH = $oldNodePath; $env:SIAAS_INSTALL_DIR = $oldInstallDir
    if ($stage -and (Test-Path $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
