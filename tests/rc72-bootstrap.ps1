# Execute the actual functions without fetching anything or changing policy.
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    (Resolve-Path scripts/install-rc.ps1).Path, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw $errors }
if ($ast.Extent.Text -match 'Set-ExecutionPolicy|Unblock-File|-ExecutionPolicy\s+Bypass') { throw 'Policy mutation' }
foreach ($func in $ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$false)) {
    Set-Item -Path ("Function:" + $func.Name) -Value $func.Body.GetScriptBlock()
}
foreach ($value in @('Restricted','AllSigned','Undefined','Unknown','','Bypass','Unrestricted')) {
    $denied = $false
    try { Assert-SiaasPolicy $value }
    catch {
        if ($_.Exception.Message -notmatch 'Get-ExecutionPolicy -List') { throw }
        $denied = $true
    }
    if (!$denied) { throw "Did not reject $value" }
}
Assert-SiaasPolicy 'RemoteSigned'
$fixture = @{ caller=@{ Effective='RemoteSigned' }; supervisor=@{ Version='5.1.1'; Effective='RemoteSigned' } }
Assert-SiaasHosts $fixture
foreach ($hostName in 'caller','supervisor') {
    $fixture[$hostName].Effective='Restricted'
    try { Assert-SiaasHosts $fixture; throw 'Missing refusal' }
    catch { if ($_.Exception.Message -notmatch 'Get-ExecutionPolicy -List') { throw } }
    $fixture[$hostName].Effective='RemoteSigned'
}
$fixture.supervisor.Version='7.6.11'
try { Assert-SiaasHosts $fixture; throw 'Missing version refusal' }
catch { if ($_.Exception.Message -notmatch 'Expected the system') { throw } }
# Exercise snapshot serialization with a real second PowerShell process.
$exe = (Get-Process -Id $PID).Path
foreach ($phase in 'before','after') {
    $snap = Get-SiaasPolicySnapshot $exe $phase
    if ($snap.phase -ne $phase -or $snap.caller.Effective -ne (Get-ExecutionPolicy).ToString() -or
        $snap.supervisor.Version -ne $PSVersionTable.PSVersion.ToString() -or !$snap.supervisor.MachinePolicy -or !$snap.supervisor.UserPolicy) { throw 'Missing snapshot' }
}
$global:LASTEXITCODE = 1
Complete-SiaasPolicyCheck $exe $true
if ($LASTEXITCODE -ne 1) { throw 'Postflight masked installer failure' }
$global:LASTEXITCODE = 0
Set-StrictMode -Version Latest
$hash = 'a' * 64
$line = "$hash  node.zip`r`n"
Assert-SiaasChecksum $line 'node.zip' $hash
foreach ($bad in @("","$line$line","$hash nodeXzip",('b' * 64 + '  node.zip'))) {
    try { Assert-SiaasChecksum $bad 'node.zip' $hash; throw 'Missing checksum refusal' }
    catch { if ($_.Exception.Message -notmatch 'Official runtime checksum') { throw } }
}
$dir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
try {
    $cache = (New-Item -ItemType Directory -Path (Join-Path $dir 'cache')).FullName
    $source = Join-Path $cache 'source.zip'
    $dest = Join-Path $dir 'source.zip'
    'bytes' | Set-Content -LiteralPath $source
    $digest = (Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant()
    Get-SiaasArchive $dest 'invalid' $digest
    if ((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -cne $digest) { throw 'Bad reuse' }
    'tampered' | Set-Content -LiteralPath $source
    try { Get-SiaasArchive $dest 'invalid' $digest; throw 'Missing refusal' }
    catch { if ($_.Exception.Message -notmatch 'integrity failure') { throw } }
} finally { Remove-Item -Recurse -Force -LiteralPath $dir }
'PASS 8 policy cases and 4 host fixtures (simulated), 2 snapshots, failure preservation, 5 checksum and 2 cache cases.'
