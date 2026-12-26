// Trio.exe: Trio without a window, as an icon next to the clock. "Open Trio.cmd" does the same with
// one. After a change, run build.cmd: it uses the compiler every Windows has, for C# 5 and no newer.
//
//   Trio.exe           opens Trio, also when it runs already
//   Trio.exe --wait    puts the icon there, and leaves it at that
//   Trio.exe --exit    ends the one that runs
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Trio")]
[assembly: AssemblyProduct("Trio")]
[assembly: AssemblyVersion("1.1.0.0")]

static class Start {
  [STAThread]
  static void Main(string[] options) {
    string folder = Path.GetDirectoryName(Application.ExecutablePath);
    // A second copy of Trio, in another folder, is another Trio.
    string id = folder.ToLowerInvariant().Replace('\\', '/');
    id = @"Local\Trio " + id.Substring(Math.Max(0, id.Length - 200)); // A name can't be longer.
    bool ending = options.Contains("--exit");
    bool alone;
    using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, id + " show", out alone))
    using (var end = new EventWaitHandle(false, EventResetMode.AutoReset, id + " end")) {
      if (!alone) (ending ? end : show).Set();
      if (!alone || ending) return;
      Application.EnableVisualStyles();
      using (var icon = new ClockIcon(folder)) {
        icon.When(show, icon.Show);
        icon.When(end, icon.End);
        if (options.Contains("--wait")) icon.Tell("Trio waits here. Right-click the icon to open it.");
        else icon.Show();
        Application.Run();
      }
    }
  }
}

/// One program without a window. What it says and that it ended is told on the thread of the icon.
sealed class Helper {
  readonly Process process = new Process();
  readonly Queue<string> last = new Queue<string>();
  public event Action<string> Said = delegate { };
  public event Action<int> Ended = delegate { };

  public Helper(Control thread, string folder, string program, string arguments) {
    var how = process.StartInfo;
    how.FileName = program;
    how.Arguments = arguments;
    how.WorkingDirectory = folder;
    how.CreateNoWindow = true;
    how.UseShellExecute = false;
    how.RedirectStandardInput = how.RedirectStandardOutput = how.RedirectStandardError = true;
    how.StandardOutputEncoding = how.StandardErrorEncoding = Encoding.UTF8;
    how.EnvironmentVariables["NO_COLOR"] = "1";
    how.EnvironmentVariables["PATH"] = Paths();
    // There is nobody to say yes to a download.
    how.EnvironmentVariables["COREPACK_ENABLE_DOWNLOAD_PROMPT"] = "0";
    DataReceivedEventHandler line = (from, e) => {
      if (!string.IsNullOrEmpty(e.Data)) On(thread, () => Note(e.Data));
    };
    process.OutputDataReceived += line;
    process.ErrorDataReceived += line;
    process.EnableRaisingEvents = true;
    process.Exited += (from, e) => On(thread, () => Ended(process.ExitCode));
  }

  /// Where Windows looks for programs, with what was installed since Trio.exe was started.
  static string Paths() {
    var all = new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.Machine, EnvironmentVariableTarget.User }
      .SelectMany(t => (Environment.GetEnvironmentVariable("PATH", t) ?? "").Split(';'));
    string npm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "npm");
    return string.Join(";", all.Concat(new[] { npm }).Where(p => p != "").Distinct(StringComparer.OrdinalIgnoreCase));
  }

  /// The end of what it said, for when it went wrong.
  public string Words { get { return string.Join("\n", last); } }

  /// False when there is no such program.
  public bool Run() {
    try { process.Start(); }
    catch (Win32Exception) { return false; }
    process.BeginOutputReadLine();
    process.BeginErrorReadLine();
    return true;
  }

  void Note(string line) {
    if (last.Count == 12) last.Dequeue();
    last.Enqueue(line);
    Said(line);
  }

  /// Closes its input, which is how the server is told to finish.
  public void Ask() {
    try { process.StandardInput.Close(); }
    catch (IOException) { }
  }

  /// Without asking. With all it started, or only itself: a video player goes on then.
  public void Stop(bool all) {
    try {
      if (!all) process.Kill();
      else Process.Start(new ProcessStartInfo("taskkill", "/f /t /pid " + process.Id) {
        CreateNoWindow = true, UseShellExecute = false,
      }).Dispose();
    }
    catch (InvalidOperationException) { } // It was done already.
    catch (Win32Exception) { }
  }

  public static void On(Control thread, Action what) {
    try { thread.BeginInvoke(what); }
    catch (InvalidOperationException) { } // Too late, the icon is gone.
  }
}

sealed class ClockIcon : IDisposable {
  const string Ready = "Trio is ready: ", Elsewhere = "Open already: ";

  readonly string folder;
  readonly NotifyIcon icon = new NotifyIcon();
  readonly ContextMenuStrip menu = new ContextMenuStrip();
  readonly ToolStripItem open, exit;
  /// Runs out when the server takes too long to finish what it is busy with.
  readonly System.Windows.Forms.Timer limit = new System.Windows.Forms.Timer { Interval = 60000 };
  /// What runs now: one after the other a check, sometimes an install, the build, and the server.
  Helper helper;
  bool serving, ending;
  /// Where Trio is, once it is there.
  string address;

  public ClockIcon(string folder) {
    this.folder = folder;
    open = menu.Items.Add("Open", null, (from, e) => Show());
    open.Font = new Font(open.Font, FontStyle.Bold);
    exit = menu.Items.Add("Exit", null, (from, e) => End());
    menu.CreateControl();
    GC.KeepAlive(menu.Handle); // Made now, so that other threads can reach this one through it.
    limit.Tick += (from, e) => { limit.Stop(); if (helper != null) helper.Stop(address == null); };
    using (var picture = Assembly.GetExecutingAssembly().GetManifestResourceStream("Trio.ico"))
      icon.Icon = new Icon(picture, SystemInformation.SmallIconSize);
    icon.ContextMenuStrip = menu;
    icon.MouseDoubleClick += (from, e) => { if (e.Button == MouseButtons.Left) Show(); };
    Refresh();
    icon.Visible = true;
  }

  public void When(WaitHandle signal, Action what) {
    ThreadPool.RegisterWaitForSingleObject(
      signal, (state, late) => Helper.On(menu, what), null, Timeout.Infinite, false);
  }

  public void Tell(string text) { icon.ShowBalloonTip(5000, "Trio", text, ToolTipIcon.None); }

  void Refresh() {
    bool on = address != null && helper != null;
    open.Enabled = !ending && (on || helper == null);
    exit.Enabled = !ending;
    icon.Text = ending ? "Trio is closing…"
      : on ? "Trio" : helper != null ? "Trio is starting…" : "Trio (not started)";
  }

  public void Show() {
    if (ending) return;
    if (helper == null) Check();
    else if (address != null) Browse();
  }

  /// Are Node.js and FFmpeg there? They can be got from here, if that is all right.
  void Check() {
    Tools("check", (code, words) => {
      if (code != 3) {
        Prepare();
        return;
      }
      string missing = words.Substring(words.LastIndexOf(':') + 1).Trim();
      var answer = MessageBox.Show(
        "Trio needs " + missing + ", and can install it for you with the installer of Windows."
          + "\n\nInstall it now?",
        "Trio", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
      if (answer == DialogResult.Yes) {
        Tell("Installing " + missing + ". This takes a few minutes. Windows may ask if it is all right.");
        Tools("install", (failed, why) => {
          if (failed == 0) Prepare();
          else Complain("That couldn’t be installed.\n\n" + why);
        });
      }
      // Without FFmpeg it runs, but knows less about your videos.
      else if (missing == "FFmpeg") Prepare();
    });
  }

  void Tools(string what, Action<int, string> then) {
    Run("cmd.exe", "/d /c tray\\tools.cmd " + what, folder, then);
  }

  void Prepare() {
    bool before = Directory.Exists(Path.Combine(folder, "node_modules"));
    Tell(before
      ? "One moment. Trio opens in your browser. Right-click this icon to stop it."
      : "The first time, Trio has to get what it needs. That takes a few minutes. Then it opens in your browser.");
    // Through cmd: corepack isn't an .exe. Goes by quickly when all is there.
    Run("cmd.exe", "/d /c \"corepack pnpm install --frozen-lockfile"
      + " --config.confirmModulesPurge=false && corepack pnpm build\"", folder, (code, words) => {
      if (code == 0) Serve();
      else Complain("Trio couldn’t get ready. It needs Node.js 22 or 24, and the internet the first time.\n\n" + words);
    });
  }

  void Serve() {
    serving = true;
    Run("node.exe", "--import tsx src/cli/serve.ts --tray", Path.Combine(folder, "server"), (code, words) => {
      // It ends well by itself when Trio is open elsewhere.
      if (code != 0) Complain("Trio has stopped.\n\n" + words);
    });
  }

  void Run(string program, string arguments, string where, Action<int, string> then) {
    var now = helper = new Helper(menu, where, program, arguments);
    if (serving) now.Said += Hear;
    now.Ended += code => {
      limit.Stop();
      if (ending) {
        Leave();
        return;
      }
      helper = null;
      address = null;
      serving = false;
      Refresh();
      then(code, now.Words);
    };
    if (!now.Run()) {
      helper = null;
      serving = false;
      Complain("Trio needs Node.js, and it isn’t on this PC. You can get it at nodejs.org.");
    }
    Refresh();
  }

  void Hear(string line) {
    bool ready = line.StartsWith(Ready);
    if (!ready && !line.StartsWith(Elsewhere)) return;
    string at = line.Substring(line.IndexOf("http", StringComparison.Ordinal));
    if (ready) address = at;
    else Tell("Trio is open in a window already. Close that one to stop it.");
    Refresh();
    Browse(at);
  }

  void Complain(string what) {
    MessageBox.Show(what, "Trio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
  }

  void Browse(string at = null) {
    if (Environment.GetEnvironmentVariable("TRIO_NO_BROWSER") == "1") return;
    try { using (Process.Start(at ?? address)) { } }
    catch (Win32Exception) { Tell("Trio is at " + (at ?? address)); }
  }

  public void End() {
    if (ending) return;
    if (helper == null) {
      Leave();
      return;
    }
    ending = true;
    Refresh();
    if (serving) {
      limit.Start();
      helper.Ask();
    } else helper.Stop(true);
  }

  void Leave() {
    icon.Visible = false;
    Application.ExitThread();
  }

  public void Dispose() {
    limit.Dispose();
    icon.Dispose();
    menu.Dispose();
  }
}
