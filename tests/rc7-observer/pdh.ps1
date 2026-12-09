# Resolve the English PDH object/counter names once, including on localized Windows.
function Get-GpuCounterPaths {
    if (!('Rc7PdhNames' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Rc7PdhNames {
    [StructLayout(LayoutKind.Sequential)] struct Info {
        public uint Size, Type, Version, Status; public int Scale, DefaultScale;
        public UIntPtr User, QueryUser; public IntPtr FullPath;
    }
    [DllImport("pdh.dll", CharSet=CharSet.Unicode)] static extern uint PdhOpenQueryW(string source, UIntPtr user, out IntPtr q);
    [DllImport("pdh.dll", CharSet=CharSet.Unicode)] static extern uint PdhAddEnglishCounterW(IntPtr q,string path,UIntPtr user,out IntPtr c);
    [DllImport("pdh.dll", CharSet=CharSet.Unicode)] static extern uint PdhGetCounterInfoW(IntPtr c,bool explain,ref uint size,IntPtr buffer);
    [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr q);
    static void Check(uint s) { if(s!=0) throw new InvalidOperationException("PDH status 0x"+s.ToString("X8")); }
    public static string Local(string english) {
        IntPtr q,c; Check(PdhOpenQueryW(null,UIntPtr.Zero,out q));
        try {
            Check(PdhAddEnglishCounterW(q,english,UIntPtr.Zero,out c));
            uint n=0; uint first=PdhGetCounterInfoW(c,false,ref n,IntPtr.Zero);
            if(first!=0x800007d2 || n==0) throw new Exception("Invalid PDH size response: "+first);
            IntPtr buf=Marshal.AllocHGlobal(checked((int)n));
            try { Check(PdhGetCounterInfoW(c,false,ref n,buf));
                return Marshal.PtrToStringUni(Marshal.PtrToStructure<Info>(buf).FullPath);
            } finally { Marshal.FreeHGlobal(buf); }
        } finally { PdhCloseQuery(q); }
    }
}
'@
    }
    foreach ($counter in 'Dedicated Usage','Shared Usage') {
        [Rc7PdhNames]::Local("\GPU Process Memory(*)\$counter")
    }
}

function Read-GpuMemory($Paths) {
    $samples = (Get-Counter -Counter $Paths -MaxSamples 1 -ErrorAction Stop).CounterSamples
    if (!$samples) { throw 'Empty PDH collection' }
    $samples
}

function Select-GpuMemory($Samples,[int]$BackendId,[string]$Luid,$Paths) {
    $names = @($Paths | ForEach-Object { ($_ -split '\\')[-1] })
    $groups = @{}
    foreach ($s in $Samples) {
        $instance = $s.InstanceName
        if ($instance -notmatch "^pid_${BackendId}_") { continue }
        if ($instance -notmatch '^pid_\d+_luid_0x([a-f0-9]+)_0x([a-f0-9]+)_phys_\d+$') { throw 'Ambiguous backend instance' }
        $adapter = '{0:x8}_{1:x8}' -f [Convert]::ToUInt32($Matches[1],16),[Convert]::ToUInt32($Matches[2],16)
        if (!$groups.ContainsKey($instance)) { $groups[$instance] = @{instance=$instance;adapter=$adapter} }
        $row = $groups[$instance]
        $counterName = ($s.Path -split '\\')[-1]
        $key = if ($counterName -ieq $names[0]) { 'dedicatedBytes' } elseif ($counterName -ieq $names[1]) { 'sharedBytes' } else { throw 'Unknown counter' }
        if ($row.ContainsKey($key)) { throw 'Duplicate backend counter' }
        if ($s.Status -notin 0,1 -or $null -eq $s.RawValue) { throw [IO.IOException]::new('Invalid counter sample') }
        $row[$key] = [uint64]$s.RawValue
    }
    $positive = @(
        foreach ($row in $groups.Values) {
            if (!$row.ContainsKey('dedicatedBytes') -or !$row.ContainsKey('sharedBytes')) { throw [IO.IOException]::new('Incomplete counter pair') }
            if ($row.sharedBytes -or $row.dedicatedBytes) { [pscustomobject]$row }
        }
    )
    if ($positive.Count -gt 1 -or ($positive.Count -and $positive[0].adapter -ne $Luid)) { throw 'Ambiguous or foreign positive GPU attribution' }
    $positive
}

function Read-UsableGpuRow($Paths,[int]$BackendId,[string]$Luid) {
    try { $samples = @(Read-GpuMemory $Paths) }
    catch { [Console]::Error.WriteLine("$( [datetime]::UtcNow.ToString('o') ) PDH collection: $_"); return }
    try { Select-GpuMemory $samples $BackendId $Luid $Paths }
    catch [IO.IOException] { [Console]::Error.WriteLine("$( [datetime]::UtcNow.ToString('o') ) PDH sample: $_") }
}
