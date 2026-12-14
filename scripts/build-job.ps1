# The caller supplies data, never a PowerShell command or execution-policy override.
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) {
    throw 'The build job requires 64-bit Windows.'
}
$spec = ConvertFrom-Json -InputObject $env:SIAAS_BUILD_JOB
Remove-Item Env:SIAAS_BUILD_JOB
if ($spec.install -isnot [bool] -or !$spec.node -or !$spec.parent -or !$spec.timeout) {
    throw 'Invalid build job.'
}
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-job.cs')))
[BuildJob]::Run($spec.node, [string[]]$spec.args, $spec.install, $spec.timeout, $spec.parent)
