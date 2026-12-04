#requires -Version 7.4
param([Parameter(Mandatory)][string]$Bundle, [switch]$DeviceFixture)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$Bundle = (Resolve-Path -LiteralPath $Bundle).Path
$manifest = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'windows-pins.json') | ConvertFrom-Json
$trusted = @{}
foreach ($name in 'wan-readiness.exe','wan-fixture-job.exe') {
    $file = Join-Path $Bundle $name
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $manifest.$name) { throw "Unexpected binary: $name" }
    $trusted[$name] = $file
}
if ((Get-ChildItem Env: | Where-Object Name -Match '^(VK_|VULKAN_|GGML_)')) { throw 'Clear driver overrides before fixtures' }
$dir = Join-Path ([IO.Path]::GetTempPath()) ('wan-fixture-' + [Guid]::NewGuid().ToString('N'))
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($owner)
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
[IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($dir),$acl)
try {
    # A sterile image directory prevents adjacent DLL substitution.
    foreach ($name in $trusted.Keys) {
        Copy-Item -LiteralPath $trusted[$name] -Destination (Join-Path $dir $name)
        if ((Get-FileHash (Join-Path $dir $name)).Hash -ine $manifest.$name) {throw 'Private copy changed'}
    }
    $modes = @('denied','reuse','single','total','foreign','output-limit','frames','wait','deadline')
    if ($DeviceFixture) { $modes += 'device' }
    foreach ($mode in $modes) {
        $stage = New-Item -ItemType Directory -Path (Join-Path $dir $mode)
        Push-Location $stage.FullName
        try {
            & (Join-Path $dir 'wan-fixture-job.exe') (Join-Path $dir 'wan-readiness.exe') $mode
            if ($LASTEXITCODE -ne 0) { throw "Fixture failed: $mode" }
            $names = @(Get-ChildItem -Force -Name)
            if ($mode -eq 'frames') {
                if ($names.Count -ne 1 -or $names[0] -cne 'result.avi') { throw 'Unexpected result set' }
                if ((Get-Item result.avi).Length -gt 4194304) { throw 'AVI exceeded quota' }
                # The upstream encoder may differ between toolchains. Independently decode and inspect all frames.
                & node (Join-Path $PSScriptRoot '../../verify-rc7-video.mjs') (Join-Path $stage.FullName 'result.avi')
            } elseif ($mode -in 'wait','deadline') {
                if ($names.Count -ne 1 -or $names[0] -cne 'started') {throw 'Unexpected interruption staging'}
            } elseif ($names.Count) {throw 'Unexpected fixture output'}
        } finally { Pop-Location }
        Remove-Item -Recurse -Force -LiteralPath $stage.FullName
    }
} finally { if (Test-Path -LiteralPath $dir) {Remove-Item -Recurse -Force -LiteralPath $dir} }
if (Test-Path -LiteralPath $dir) {throw 'Staging cleanup failed'}
'FIXTURES PASS. Driver-private memory ceiling remains unqualified. Inference disabled.'
