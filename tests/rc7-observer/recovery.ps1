function Recover-InterruptedCase($OldCase,$OutputDir,$Node,$Reader) {
    $oldResult = Get-Content -Raw -LiteralPath (Join-Path $OldCase 'result.json') | ConvertFrom-Json
    if ($oldResult.candidate -cne '4fb333c05272aca607a448be2fe667082a83ef02' -or
        $oldResult.test -ne 'cancel' -or $oldResult.status -ne 'INCOMPLETE') { throw 'Expected the original incomplete cancellation case.' }
    $profileDir = Join-Path $OldCase 'profile'
    $dbPath = Join-Path $profileDir 'siaas.sqlite'
    if (!(Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw 'Missing original database.' }
    $snapshot = (New-Item -ItemType Directory -Path (Join-Path $OutputDir 'db-snapshot')).FullName
    # Hold read handles denying all writers across DB/WAL while copying. SQLite may
    # create a private SHM when opening the snapshot. Never open the original via SQLite.
    $locks = @{}
    try {
        foreach ($suffix in '','-wal','-shm','-journal') {
            $p = $dbPath + $suffix
            if (Test-Path -LiteralPath $p) { $locks[$p] = [IO.File]::Open($p,'Open','Read','Read') }
        }
        foreach ($p in $locks.Keys) {
            if ($p.EndsWith('-shm')) { continue }
            $output = [IO.File]::Open((Join-Path $snapshot ([IO.Path]::GetFileName($p))),'CreateNew','Write','None')
            try { $locks[$p].CopyTo($output) } finally { $output.Dispose() }
        }
        $json = & $Node $Reader (Join-Path $snapshot 'siaas.sqlite')
        if ($LASTEXITCODE -ne 0) { throw 'Snapshot inspection failed.' }
        $report = ($json -join "`n") | ConvertFrom-Json
        $stage = Join-Path $profileDir 'media-staging-windows'
        $report | Add-Member stagingEntries $(if(Test-Path -LiteralPath $stage){@(Get-ChildItem -Force -LiteralPath $stage).Count}else{$null})
        $report | Add-Member originalResult $oldResult
        $report | Add-Member logDiagnostics @(Get-ChildItem -LiteralPath $OldCase -Filter '*.log' | Select-String -Pattern 'Timeout|timed out|INCOMPLETE|Get-CimInstance' | ForEach-Object {$_.Line})
        $csvs = @(Get-ChildItem -LiteralPath $OldCase -Filter 'gpu-samples-*.csv')
        $report | Add-Member monitorFiles @(foreach ($f in $csvs) {
            $rows = @(Import-Csv -LiteralPath $f.FullName)
            @{name=$f.Name;rows=$rows.Count;positive=@($rows | Where-Object {[uint64]$_.dedicatedBytes -or [uint64]$_.sharedBytes}).Count;sha256=(Get-FileHash -LiteralPath $f.FullName).Hash}
        })
        $report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $OutputDir 'recovery.json')
    } finally {
        foreach ($stream in $locks.Values) { $stream.Dispose() }
        Remove-Item -LiteralPath $snapshot -Force -Recurse
    }
}
