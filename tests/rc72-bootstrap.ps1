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
foreach ($value in @('Restricted','AllSigned','Undefined','Unknown','')) {
    $denied = $false
    try { Assert-SiaasPolicy $value }
    catch {
        if ($_.Exception.Message -notmatch 'Get-ExecutionPolicy -List') { throw }
        $denied = $true
    }
    if (!$denied) { throw "Did not reject $value" }
}
foreach ($value in @('RemoteSigned','Unrestricted','Bypass')) { Assert-SiaasPolicy $value }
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
'PASS policy cases 8, cache cases 2. Simulated policy values only.'
