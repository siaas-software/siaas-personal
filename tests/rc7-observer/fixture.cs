// Native-observer fixture only. Does not read models or load SIAAS components.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
class Fixture {
    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter, uint type, IntPtr sw, uint flags,
        IntPtr levels, uint count, uint sdk, out IntPtr device, out uint level, out IntPtr context);
    [StructLayout(LayoutKind.Sequential)] struct BufferDesc {
        public uint Size, Usage, Bind, Cpu, Misc, Stride;
    }
    [StructLayout(LayoutKind.Sequential)] struct InitialData {
        public IntPtr Data; public uint Pitch, Slice;
    }
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int CreateBuffer(IntPtr device,ref BufferDesc desc,ref InitialData initial,out IntPtr buffer);
    static void Main(string[] args) {
        IntPtr device=IntPtr.Zero, context=IntPtr.Zero, buffer=IntPtr.Zero, data=IntPtr.Zero;
        try {
            if(args[0]=="gpu") {
                uint level;
                Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero,1,IntPtr.Zero,0,IntPtr.Zero,0,7,out device,out level,out context));
                var create=(CreateBuffer)Marshal.GetDelegateForFunctionPointer(
                    Marshal.ReadIntPtr(Marshal.ReadIntPtr(device),3*IntPtr.Size),typeof(CreateBuffer));
                byte[] bytes=new byte[8*1024*1024];
                data=Marshal.AllocHGlobal(bytes.Length); Marshal.Copy(bytes,0,data,bytes.Length);
                var desc=new BufferDesc{Size=(uint)bytes.Length,Bind=1};
                var init=new InitialData{Data=data};
                Marshal.ThrowExceptionForHR(create(device,ref desc,ref init,out buffer));
            }
            var clock=System.Diagnostics.Stopwatch.StartNew();
            while(!File.Exists(args[1]) && clock.Elapsed.TotalSeconds<60) Thread.Sleep(50);
        } finally {
            if(buffer!=IntPtr.Zero) Marshal.Release(buffer);
            if(context!=IntPtr.Zero) Marshal.Release(context);
            if(device!=IntPtr.Zero) Marshal.Release(device);
            if(data!=IntPtr.Zero) Marshal.FreeHGlobal(data);
        }
    }
}
