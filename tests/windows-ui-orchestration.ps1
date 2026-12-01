# Exercise the actual runner's two-suite control flow without installing anything.
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw (Join-Path $PSScriptRoot '../scripts/qualify-windows-ui.ps1')
$start = $source.IndexOf('    $uiFailures = @()')
$end = $source.IndexOf('} finally {', $start)
if ($start -lt 0 -or $end -lt 0) { throw 'Runner UI block missing' }
$block = [scriptblock]::Create($source.Substring($start, $end - $start))
$EvidenceDir = Join-Path ([IO.Path]::GetTempPath()) ('siaas-runner-control-' + [guid]::NewGuid())
New-Item -ItemType Directory $EvidenceDir | Out-Null
$node = 'unused'
function Invoke-Checked([string]$Name,[string]$Exe,[string[]]$Arguments) {
    $script:observed += $Name
    if ($script:failStages -contains $Name) { throw "$Name fixture failure" }
}
try {
    foreach ($case in @('approval-media-ui','electron-ui','both','none')) {
        $script:observed = @()
        $script:failStages = switch ($case) { 'both' { @('approval-media-ui','electron-ui') }; 'none' { @() }; default { @($case) } }
        $failed = $false
        try { & $block } catch { $failed = $true }
        if (($script:observed -join ',') -ne 'approval-media-ui,electron-ui') { throw 'A suite was skipped' }
        if ($failed -ne ($case -ne 'none')) { throw 'Incorrect aggregate result' }
        $gate = Get-Content -Raw (Join-Path $EvidenceDir 'gate.txt')
        if (($gate -match 'AUTOMATED UI PASS') -ne ($case -eq 'none')) { throw 'Incorrect gate result' }
        "PASS $case : both suites attempted, aggregate gate preserved"
    }
} finally { Remove-Item -LiteralPath $EvidenceDir -Recurse -Force }
