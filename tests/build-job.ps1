# Cross-host marshalling and quoting checks only. No native Windows claim.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$script = [IO.File]::ReadAllText((Join-Path $root 'scripts/build-job.ps1'))
[void][scriptblock]::Create($script)
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $root 'scripts/build-job.cs')))
if ([IntPtr]::Size -ne 8) { throw '64-bit test process required' }
$sizes = @{ Limits = 144; Accounting = 48; Startup = 112; Child = 24 }
foreach ($key in $sizes.Keys) {
    $type = [BuildJob].GetNestedType($key, [Reflection.BindingFlags]::NonPublic)
    if ([Runtime.InteropServices.Marshal]::SizeOf([type]$type) -ne $sizes[$key]) { throw $key }
}
if ([BuildJob]::Quote('') -cne '""' -or
    [BuildJob]::Quote('C:\path with spaces\') -cne '"C:\path with spaces\\"' -or
    [BuildJob]::Quote('say "hello"') -cne '"say \"hello\""' -or
    [BuildJob]::Quote('a\"b') -cne '"a\\\"b"') { throw 'Incorrect argument quoting' }
$rejected = $false
try { [void][BuildJob]::Quote("a$([char]0)b") } catch { $rejected = $true }
if (!$rejected) { throw 'NUL accepted' }
Write-Output 'PASS Windows wrapper syntax, C# compilation, four 64-bit layouts, argument quoting and NUL refusal'
