$ErrorActionPreference='Stop'
. "$PSScriptRoot/pdh.ps1"
$paths=@('\GPU Process Memory(*)\Dedicated Usage','\GPU Process Memory(*)\Shared Usage')
$luid='00000000_000159f5'
function Samples($id,$low,$shared,$status) {
    $inst="pid_${id}_luid_0x00000000_0x${low}_phys_0"
    foreach ($n in 0,1) { [pscustomobject]@{InstanceName=$inst;Path=$paths[$n];RawValue=($shared*$n);Status=$status} }
}
$good=@(Samples 91 '000159f5' 8192 0)
function Check($ok,$msg){if(!$ok){throw $msg}}
Check ((Select-GpuMemory $good 91 $luid $paths).sharedBytes -eq 8192) 'positive'
Check (!(Select-GpuMemory $good 92 $luid $paths)) 'wrong PID'
Check (!(Select-GpuMemory @(Samples 91 '000159f5' 0 0) 91 $luid $paths)) 'zero'
foreach($case in 'foreign','multi','partial','bad-status','duplicate') {
    $samples=switch ($case) {
       'foreign' { Samples 91 '000159f6' 1 0 }
       'multi' { $good; Samples 91 '000159f6' 1 0 }
       'partial' { $good[0] }
       'bad-status' { Samples 91 '000159f5' 1 123 }
       'duplicate' { $good; $good[0] }
    }
    $rejected=$false
    try { $null=Select-GpuMemory $samples 91 $luid $paths } catch { $rejected=$true }
    Check $rejected $case
}
$script:calls=0
function Read-GpuMemory($Paths){$script:calls++;if($script:calls -eq 1){throw 'simulated transient counter timeout'}; $good}
Check (!(Read-UsableGpuRow $paths 91 $luid)) 'timeout signaled activity'
Check ((Read-UsableGpuRow $paths 91 $luid).sharedBytes -eq 8192) 'subsequent valid sample'
'PASS counter selection and timeout recovery'
