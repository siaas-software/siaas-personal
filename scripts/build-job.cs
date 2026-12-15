// Compiled by the system Windows PowerShell for this invocation only.
// Keep the non-inheritable job handle in the supervisor. The kernel assigns
// the worker at creation, before it can run or be orphaned by cancellation.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class BuildJob {
    const uint KillOnClose = 0x2000, JobTime = 4, ActiveProcess = 8, JobMemory = 0x200;
    const int ExtendedLimitInformation = 9, BasicAccountingInformation = 1;
    const uint ExtendedStartup = 0x80000, NoWindow = 0x08000000;
    const int JobList = 0x2000D;

    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinSet, MaxSet;
        public uint Active;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long User, Kernel, PeriodUser, PeriodKernel;
        public uint Faults, Total, Active, Terminated;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, Width, Height, Cols, Rows, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error, Attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child {
        public IntPtr Process, Thread;
        public uint Pid, Tid;
    }

    [DllImport("kernel32.dll", SetLastError=true, ExactSpelling=true)]
    static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int type, ref Limits data, int size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int type, out Limits data, int size, IntPtr length);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int type, out Accounting data, int size, IntPtr length);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr bytes);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr key, IntPtr data,
        IntPtr bytes, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")]
    static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern bool CreateProcessW(string exe, StringBuilder line, IntPtr processSecurity,
        IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string cwd,
        ref Startup startup, out Child child);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(uint rights, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint ms);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static void Check(bool ok) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    // Win32 argv quoting, including empty arguments, embedded quotes and final slashes.
    public static string Quote(string arg) {
        var value = new StringBuilder("\"");
        int count = 0;
        foreach (char c in arg) {
            if (c == '\\') { count++; continue; }
            if (c == '\0') throw new ArgumentException("NUL in argument");
            value.Append('\\', c == '"' ? 2 * count + 1 : count).Append(c);
            count = 0;
        }
        return value.Append('\\', 2 * count).Append('"').ToString();
    }

    static void Configure(IntPtr job, bool install) {
        var limits = new Limits();
        limits.Flags = KillOnClose;
        if (install) {
            limits.Flags |= JobTime | JobMemory | ActiveProcess;
            limits.JobTime = 300L * 10000000;
            limits.JobMemory = new UIntPtr(4294967296UL);
            limits.Active = 1;
        }
        int size = Marshal.SizeOf(typeof(Limits));
        Check(SetInformationJobObject(job, ExtendedLimitInformation, ref limits, size));
        Limits actual;
        Check(QueryInformationJobObject(job, ExtendedLimitInformation, out actual, size, IntPtr.Zero));
        if (actual.Flags != limits.Flags || actual.JobTime != limits.JobTime ||
            actual.JobMemory != limits.JobMemory || actual.Active != limits.Active)
            throw new InvalidOperationException("Job limit readback failed");
    }

    public static void Run(string node, string[] args, bool install, uint timeout, uint parentPid) {
        var line = new StringBuilder(Quote(node));
        foreach (string arg in args) line.Append(' ').Append(Quote(arg));
        var zero = IntPtr.Zero;
        IntPtr parent = zero, list = zero, slot = zero, bytes = zero;
        var child = new Child();
        var job = CreateJobObjectW(zero, zero);
        Check(job != zero);
        bool initialized = false;
        try {
            Configure(job, install);
            parent = OpenProcess(0x100000, false, parentPid); // SYNCHRONIZE
            Check(parent != zero);
            InitializeProcThreadAttributeList(zero, 1, 0, ref bytes);
            Check(bytes != zero);
            list = Marshal.AllocHGlobal(bytes);
            Check(InitializeProcThreadAttributeList(list, 1, 0, ref bytes));
            initialized = true;
            slot = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(slot, job);
            Check(UpdateProcThreadAttribute(list, 0, new IntPtr(JobList), slot,
                new IntPtr(IntPtr.Size), zero, zero));
            var startup = new Startup();
            startup.Size = (uint)Marshal.SizeOf(typeof(Startup));
            startup.Attributes = list;
            Check(CreateProcessW(node, line, zero, zero, true, ExtendedStartup | NoWindow,
                zero, null, ref startup, out child));
            uint result = WaitForMultipleObjects(2, new IntPtr[] { parent, child.Process }, false, timeout);
            if (result != 1) throw new InvalidOperationException("Build parent lost, timeout or wait failure");
            uint code;
            Check(GetExitCodeProcess(child.Process, out code));
            if (code != 0) throw new InvalidOperationException("Build child failed: " + code);
            Accounting usage;
            Check(QueryInformationJobObject(job, BasicAccountingInformation, out usage,
                Marshal.SizeOf(typeof(Accounting)), zero));
            if (usage.Active != 0 || usage.Terminated != 0)
                throw new InvalidOperationException("Job limit reached or unfinished children");
        } finally {
            if (child.Process != zero) {
                TerminateJobObject(job, 1);
                CloseHandle(child.Thread);
                CloseHandle(child.Process);
            }
            if (initialized) DeleteProcThreadAttributeList(list);
            if (slot != zero) Marshal.FreeHGlobal(slot);
            if (list != zero) Marshal.FreeHGlobal(list);
            if (parent != zero) CloseHandle(parent);
            CloseHandle(job);
        }
    }
}
