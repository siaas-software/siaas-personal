#requires -Version 7.4
[CmdletBinding()]
param([string]$OldCase, [ValidateSet('InspectAndProbe','ProbeOnly','Recover','AuthorizedCancel')][string]$Mode='InspectAndProbe',
      [string]$ProbeReceipt, [string]$Backend, [string]$Model,
      [string]$CacheDir=(Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'))
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
# Capture the entry script before running any child or dot-sourced scripts.
$runnerFile = Get-Item -LiteralPath $PSCommandPath
$diagnosticDir = $runnerFile.Directory.FullName
function DiagnosticFile([string]$name) {
    $file = Get-Item -LiteralPath (Join-Path $diagnosticDir $name) -ErrorAction Stop
    if ($file -isnot [IO.FileInfo] -or ![IO.Path]::IsPathFullyQualified($file.FullName)) {
        throw "Expected an absolute diagnostic file: $name"
    }
    $file.FullName
}
function BuildObserverFixture([string]$compiler,[string]$source,[string]$destination) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Item -LiteralPath $compiler -ErrorAction Stop).FullName
    $info.WorkingDirectory = [IO.Path]::GetDirectoryName($source)
    $info.UseShellExecute = $false
    foreach ($arg in @('/nologo','/target:exe','/platform:x64',"/out:$destination",$source)) {
        $info.ArgumentList.Add($arg)
    }
    Write-Host "Compiling fixture: $source"
    $process = [Diagnostics.Process]::Start($info)
    try {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Fixture compiler exit $($process.ExitCode): $source" }
    } finally { $process.Dispose() }
    if (!(Test-Path -LiteralPath $destination -PathType Leaf)) { throw "Missing compiled fixture: $destination" }
}
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64') { throw 'Use native x64 PowerShell 7 on the enrolled Windows PC.' }
$sha = '4fb333c05272aca607a448be2fe667082a83ef02'
$workerHash = 'd7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86'
function Verify($file,$hash) {
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $hash) { throw "SHA-256 mismatch: $file" }
}
function LocalPath($value,$prompt) {
    if (!$value) { $value = Read-Host $prompt }
    (Get-Item -LiteralPath ($value.Trim('"'))).FullName
}

$OldCase = LocalPath $OldCase 'Original cancel-... folder containing result.json and profile'
$trial = Split-Path -Parent $OldCase
$marker = Join-Path $trial "used-$sha-cancel.txt"
if ((Get-Content -Raw -LiteralPath $marker).Trim() -ine $OldCase) { throw 'Case does not match the retained authorization marker.' }
$nodeDir = Join-Path $OldCase 'node-v24.22.0-win-x64'
$node = Join-Path $nodeDir 'node.exe'
function VerifyEntry($zipFile,$member,$installed) {
    $z=[IO.Compression.ZipFile]::OpenRead($zipFile)
    try {
        $entry=$z.GetEntry($member)
        if (!$entry) { throw "Missing archive member: $member" }
        $stream=$entry.Open()
        try { Verify $installed ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))) }
        finally { $stream.Dispose() }
    } finally { $z.Dispose() }
}
$nodeZip=Join-Path $CacheDir 'node-v24.22.0-win-x64.zip'
Verify $nodeZip 'f9683a19877e12a9b167305c8db71040d812876359de21f0d2e97c3f321f80c3'
VerifyEntry $nodeZip 'node-v24.22.0-win-x64/node.exe' $node
$env:PATH="$nodeDir;$env:PATH"
$output=(New-Item -ItemType Directory -Path (Join-Path $trial ('observer-evidence-'+[guid]::NewGuid()))).FullName
Write-Host "Private evidence: $output"
if ($Mode -in 'InspectAndProbe','Recover') {
    . (DiagnosticFile 'recovery.ps1')
    Recover-InterruptedCase $OldCase $output $node (DiagnosticFile 'recover.mjs')
    if ($Mode -eq 'Recover') { return }
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Rc7Adapter {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Desc {
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Name;
        public uint Vendor, Device, Subsystem, Revision;
        public UIntPtr DedicatedVideo, DedicatedSystem, Shared;
        public uint Low, High;
    }
    [DllImport("dxgi.dll",ExactSpelling=true)] static extern int CreateDXGIFactory(ref Guid id,out IntPtr factory);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int Enum(IntPtr self,uint n,out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int Get(IntPtr self,out Desc desc);
    static T Slot<T>(IntPtr p,int index) where T:Delegate {
        return Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(p), index*IntPtr.Size));
    }
    public static string Find(uint vendor,uint device) {
        Guid iid=new Guid("7b7166ec-21c7-44ae-b21a-c9ae321ae369");
        IntPtr f; Marshal.ThrowExceptionForHR(CreateDXGIFactory(ref iid,out f));
        string result=null;
        try {
            var enumerate=Slot<Enum>(f,7);
            for(uint i=0;;i++) {
                IntPtr a; int hr=enumerate(f,i,out a);
                if(unchecked((uint)hr)==0x887A0002) break;
                Marshal.ThrowExceptionForHR(hr);
                try {
                    Desc d; Marshal.ThrowExceptionForHR(Slot<Get>(a,8)(a,out d));
                    if(d.Vendor==vendor && d.Device==device) {
                        if(result!=null) throw new Exception("Ambiguous enrolled DXGI adapter");
                        result=String.Format("{0:x8}_{1:x8}",d.High,d.Low);
                    }
                } finally { Marshal.Release(a); }
            }
        } finally { Marshal.Release(f); }
        return result ?? throw new Exception("Enrolled adapter unavailable");
    }
}
'@

$original=Get-Content -LiteralPath (Join-Path $OldCase 'result.json') -Raw | ConvertFrom-Json
$luid=[Rc7Adapter]::Find(0x8086,0xa7a1)
if ($luid -cne $original.adapterLuid) { throw 'Adapter LUID changed since the incomplete case; review the new binding.' }
$env:SIAAS_RC7_ADAPTER_LUID=$luid
$observer = DiagnosticFile '../windows-gpu-observer.ps1'
$harness = DiagnosticFile '../windows-gpu-interruption.mjs'
$fixtureSource = DiagnosticFile 'fixture.cs'
$probe = DiagnosticFile 'probe.mjs'
$inputs=[ordered]@{}
foreach($file in @($observer,$harness,(DiagnosticFile 'pdh.ps1'),$probe,$fixtureSource,$runnerFile.FullName)) {
    $inputs[[IO.Path]::GetFileName($file)]=(Get-FileHash -LiteralPath $file).Hash
}
if ($Mode -in 'InspectAndProbe','ProbeOnly') {
    & (DiagnosticFile 'selection.test.ps1')
    $compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $fixture=[IO.Path]::Combine($output,'observer-fixture.exe')
    BuildObserverFixture $compiler $fixtureSource $fixture
    & $node $probe $output $fixture $observer
    [ordered]@{candidate=$sha;status='PASS';test='D3D11 observer fixture';oldCase=$OldCase;adapterLuid=$luid;inputs=$inputs} |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output 'observer-pass.json')
    Write-Host "Observer-only verification passed: $output/observer-pass.json"
    return
}
# The first attempt's marker is permanent. This separate entry point needs a new
# maintainer decision after review of the diagnostic receipt.
if (!$ProbeReceipt) { throw 'A reviewed native observer receipt and a new cancellation authorization are required.' }
$pass=Get-Content -Raw -LiteralPath $ProbeReceipt | ConvertFrom-Json -AsHashtable
if ($pass.status -cne 'PASS' -or $pass.test -cne 'D3D11 observer fixture' -or $pass.candidate -cne $sha -or $pass.oldCase -ine $OldCase -or $pass.adapterLuid -cne $luid) { throw 'Probe receipt mismatch.' }
foreach ($key in $inputs.Keys) { if ($inputs[$key] -cne $pass.inputs[$key]) { throw "Harness changed: $key" } }
if ((Read-Host 'Only after NEW maintainer authorization, enter AUTHORIZED CANCEL') -cne 'AUTHORIZED CANCEL') { throw 'No new authorization asserted' }
$Backend=LocalPath $Backend 'Verified local backend archive'
$Model=LocalPath $Model 'Verified local SDXS model'
Verify $Backend 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604'
Verify $Model '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a'
$root=Join-Path $OldCase "siaas-personal-$sha"
$zip=Join-Path $CacheDir "siaas-personal-$sha.zip"
Verify $zip '81e9e4f9ac42c074a5150d60a26bef793b1c7c5d9cf41e58023672ee8bd4cdfc'
$z=[IO.Compression.ZipFile]::OpenRead($zip)
try {
    foreach ($entry in $z.Entries) {
        if (!$entry.Name) { continue }
        $prefix="siaas-personal-$sha/"
        if (!$entry.FullName.StartsWith($prefix)) {throw 'Unexpected source root'}
        $stream=$entry.Open()
        try { Verify (Join-Path $root $entry.FullName.Substring($prefix.Length)) ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))) }
        finally {$stream.Dispose()}
    }
} finally {$z.Dispose()}
Set-Location -LiteralPath $root
if (!(Test-Path '.next/standalone/server.js') -or !(Test-Path 'node_modules/electron/dist/electron.exe')) {throw 'Original prepared build missing'}
$worker='.next/standalone/scripts/windows-media-worker.exe'
Verify $worker $workerHash
$accepted=Get-Content -Raw -LiteralPath (Join-Path $trial 'check-profile.json') | ConvertFrom-Json
$live=(& $worker --check-profile) | ConvertFrom-Json
foreach ($field in 'device','vendorId','deviceId','deviceType','driverId','windowsDriver','vulkanApiVersion','driverVersion','deviceUUID','driverUUID') {
    if (!$live.$field -or $live.$field -cne $accepted.$field) {throw "Enrolled binding mismatch: $field"}
}
if ($live.windowsDriver -cne '32.0.101.6737' -or $live.driverVersion -ne 1661521 -or $live.vulkanApiVersion -ne 4210997 -or
    $live.availableLocalHeapBytes -lt 2GB -or [long](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory*1KB -lt 6GB -or
    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($output)).AvailableFreeSpace -lt 4GB) {throw 'Host admission failed'}
$profileDir=(New-Item -ItemType Directory -Path (Join-Path $output 'profile')).FullName
$env:SIAAS_NODE_EXECUTABLE=$node
$env:SIAAS_RC7_WORKER_SHA256=$workerHash
$env:SIAAS_RC7_WINDOWS_DRIVER=$live.windowsDriver
$env:SIAAS_RC7_VK_BINDING="$($live.vulkanApiVersion):$($live.driverVersion):$($live.deviceUUID):$($live.driverUUID)"
$env:SIAAS_RC7_VULKAN_QUALIFICATION='1'
Write-Host "Use the fresh direct assistant, no model, local Media Engine, bounded Vulkan image option, media.image.generate = Ask."
Write-Host "Backend: $Backend"
Write-Host "Model: $Model"
Write-Host '/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}'
Write-Host 'Submit once. Wait for ARMED before approving once.'
$lock=[IO.File]::Open((Join-Path $trial "used-$sha-cancel-observer-v2.txt"),'CreateNew','Write','None')
try {$lock.Write([Text.Encoding]::UTF8.GetBytes($output))} finally {$lock.Dispose()}
$status='INCOMPLETE'
try {
    & $node $harness cancel $profileDir 2>&1 | Tee-Object -FilePath (Join-Path $output 'playwright.log')
    if ($LASTEXITCODE -ne 0) {throw "Harness exit $LASTEXITCODE"}
    $receipt=Get-Content -LiteralPath (Join-Path $output 'playwright.log') | Where-Object {$_.StartsWith('{"mode":"cancel",')} | Select-Object -Last 1 | ConvertFrom-Json
    if (!$receipt.traceId -or $receipt.terminal -cne 'tool.cancelled' -or $receipt.artifactDelta -ne 0 -or $receipt.stagingEntries -ne 0) {throw 'Missing terminal evidence'}
    $status='PASS'
} finally {
    [ordered]@{candidate=$sha;status=$status;test='cancel';adapterLuid=$luid;harness=$receipt} |
        ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $output 'result.json')
}
