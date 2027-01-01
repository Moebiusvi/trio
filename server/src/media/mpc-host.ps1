# The window MPC reports to: starts MPC, asks for the position every two seconds and prints what it
# hears, one line at a time. Started by track.ts; ends when the player is closed.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class MpcHost : NativeWindow {
  [StructLayout(LayoutKind.Sequential)] struct Data { public IntPtr id; public int size; public IntPtr text; }
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr to, int msg, IntPtr from, ref Data d, int flags, int ms, out IntPtr result);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
  IntPtr player = IntPtr.Zero;
  static void Say(string kind, string text) { Console.WriteLine(kind + "\t" + text); Console.Out.Flush(); }
  void Send(uint command) {
    Data d = new Data(); d.id = new IntPtr((long)command); d.size = 0; d.text = IntPtr.Zero;
    IntPtr r; SendMessageTimeout(player, 0x4A, Handle, ref d, 2, 1500, out r);
  }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x4A) {
      Data d = (Data)Marshal.PtrToStructure(m.LParam, typeof(Data));
      string text = d.text == IntPtr.Zero ? "" : Marshal.PtrToStringUni(d.text, Math.Max(0, d.size / 2)).TrimEnd('\0');
      uint id = unchecked((uint)d.id.ToInt64());
      if (id == 0x50000000) player = new IntPtr(long.Parse(text));
      else if (id == 0x50000001) Say("state", text);
      else if (id == 0x50000003) Say("playing", text);
      else if (id == 0x50000007 || id == 0x50000008) Say("at", text);
      else if (id == 0x50000009) Say("finished", "");
      m.Result = new IntPtr(1);
      return;
    }
    base.WndProc(ref m);
  }
  public static void Run(string exe, string args) {
    MpcHost host = new MpcHost();
    host.CreateHandle(new CreateParams());
    ProcessStartInfo info = new ProcessStartInfo(exe, args + " /new /slave " + host.Handle.ToInt64());
    info.UseShellExecute = false;
    info.WorkingDirectory = System.IO.Path.GetTempPath();
    Process p = Process.Start(info);
    AllowSetForegroundWindow(p.Id);
    Say("started", "");
    Timer timer = new Timer(); timer.Interval = 2000;
    timer.Tick += delegate {
      if (p.HasExited) { Say("closed", ""); Application.ExitThread(); return; }
      if (host.player != IntPtr.Zero) host.Send(0xA0003004);
    };
    timer.Start();
    Application.Run();
  }
}
'@
[MpcHost]::Run($env:TRIO_PLAYER, $env:TRIO_ARGS)
