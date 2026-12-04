// Dusk helper: one JSON request per stdin line, one JSON reply per stdout line.
// Handles what Node can't reach easily: volume, now-playing media, network, Start-menu apps and icons.
// A small compiled exe (~10 MB) instead of a PowerShell process (~50-90 MB). Built by build.cmd.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Windows.Media.Control;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float level, Guid ctx);
  int j();
  int GetMasterVolumeLevelScalar(out float level);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid ctx);
  int GetMute(out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, int p, out IAudioEndpointVolume v); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo { }

[ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemImageFactory { void GetImage(SIZE size, int flags, out IntPtr phbm); }
[StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }

static class Helper {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory item);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr h);

  static IAudioEndpointVolume Vol() {
    var e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo(); IMMDevice d;
    Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d));
    IAudioEndpointVolume v; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, 0, out v)); return v;
  }
  static object VolState() {
    var v = Vol(); float x; bool m; v.GetMasterVolumeLevelScalar(out x); v.GetMute(out m);
    return new Dictionary<string, object> { { "v", Math.Round(x, 3) }, { "m", m } };
  }

  static void SaveIcon(string parsingName, int px, string outPng) {
    IShellItemImageFactory f;
    SHCreateItemFromParsingName(parsingName, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    IntPtr hbm; f.GetImage(new SIZE { cx = px, cy = px }, 0x1, out hbm);
    try {
      using (var tmp = Image.FromHbitmap(hbm)) {
        var data = tmp.LockBits(new Rectangle(0, 0, tmp.Width, tmp.Height), ImageLockMode.ReadOnly, tmp.PixelFormat);
        // FromHbitmap drops alpha; re-wrap the same pixels as ARGB to keep transparency
        using (var bmp = new Bitmap(data.Width, data.Height, data.Stride, PixelFormat.Format32bppArgb, data.Scan0))
        using (var copy = new Bitmap(bmp)) { tmp.UnlockBits(data); copy.Save(outPng, ImageFormat.Png); }
      }
    } finally { DeleteObject(hbm); }
  }

  static GlobalSystemMediaTransportControlsSessionManager mgr;
  static object Media() {
    if (mgr == null) mgr = GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask().Result;
    var s = mgr.GetCurrentSession(); if (s == null) return null;
    var p = s.TryGetMediaPropertiesAsync().AsTask().Result;
    var playing = s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
    return new Dictionary<string, object> { { "title", p.Title }, { "artist", p.Artist }, { "playing", playing }, { "app", s.SourceAppUserModelId } };
  }

  static object Net() {
    var psi = new System.Diagnostics.ProcessStartInfo("netsh", "wlan show interfaces") { UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true };
    string w; using (var pr = System.Diagnostics.Process.Start(psi)) { w = pr.StandardOutput.ReadToEnd(); pr.WaitForExit(); }
    var ssid = Regex.Match(w, @"^\s*SSID\s*:\s*(.+)$", RegexOptions.Multiline);
    if (ssid.Success) {
      var sig = Regex.Match(w, @"^\s*Signal\s*:\s*(\d+)%", RegexOptions.Multiline);
      return new Dictionary<string, object> { { "type", "wifi" }, { "name", ssid.Groups[1].Value.Trim() }, { "strength", sig.Success ? int.Parse(sig.Groups[1].Value) : 0 } };
    }
    var up = NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType == NetworkInterfaceType.Ethernet);
    if (up != null) return new Dictionary<string, object> { { "type", "ethernet" }, { "name", up.Name } };
    return new Dictionary<string, object> { { "type", "offline" } };
  }

  static readonly Regex noise = new Regex(@"Uninstall|Documentation|Release Notes|FAQ|Web Site|Website|Readme|Help|Support Center|Sample|Reference|Tools for|Debuggable|App Cert|Verifier|ODBC|Developer (Command|PowerShell)|iSCSI|Component Services|Print Management|Local Security|Recovery Drive|Memory Diagnostic|Steps Recorder|Math Input|\(x86\)");
  // every Start-menu app (what Get-StartApps lists) with a 96px icon cached in dir
  static object Apps(string dir) {
    Directory.CreateDirectory(dir);
    var shell = Type.GetTypeFromProgID("Shell.Application");
    dynamic sh = Activator.CreateInstance(shell);
    var found = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    foreach (dynamic it in sh.NameSpace("shell:AppsFolder").Items()) {
      string name = it.Name, id = it.Path;
      if (!string.IsNullOrEmpty(name) && !noise.IsMatch(name) && !found.ContainsKey(name)) found[name] = id;
    }
    var list = new List<object>(); int i = 0;
    foreach (var a in found) {
      var png = Path.Combine(dir, "app" + i++ + ".png");
      try { if (!File.Exists(png)) SaveIcon("shell:AppsFolder\\" + a.Value, 96, png); } catch { continue; }
      list.Add(new Dictionary<string, object> { { "name", a.Key }, { "id", a.Value }, { "icon", png } });
    }
    return list;
  }

  // ---- tray icons: the apps Windows shows under its hidden-icons arrow (and next to the clock) ----
  // Reads the buttons of Explorer's (hidden) notification-area toolbars. Each button's data points at the
  // icon's owner window, which gives the process. Runs inside Explorer's memory, so it's copied out.
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr addr, UIntPtr size, uint type, uint prot);
  [DllImport("kernel32.dll")] static extern bool VirtualFreeEx(IntPtr p, IntPtr addr, UIntPtr size, uint type);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr p, IntPtr addr, byte[] buf, UIntPtr size, out UIntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  static IEnumerable<IntPtr> TrayToolbars() {
    var tray = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Shell_TrayWnd", null);
    var notify = FindWindowEx(tray, IntPtr.Zero, "TrayNotifyWnd", null);
    var pager = FindWindowEx(notify, IntPtr.Zero, "SysPager", null);
    var shown = FindWindowEx(pager, IntPtr.Zero, "ToolbarWindow32", null);
    if (shown != IntPtr.Zero) yield return shown;
    var over = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "NotifyIconOverflowWindow", null);
    var hidden = FindWindowEx(over, IntPtr.Zero, "ToolbarWindow32", null);
    if (hidden != IntPtr.Zero) yield return hidden;
  }
  static object Tray() {
    var list = new List<object>(); var seen = new HashSet<uint>();
    foreach (var tb in TrayToolbars()) {
      uint epid; GetWindowThreadProcessId(tb, out epid);
      var proc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, epid);   // VM_OPERATION | VM_READ | VM_WRITE
      if (proc == IntPtr.Zero) continue;
      var mem = VirtualAllocEx(proc, IntPtr.Zero, (UIntPtr)4096, 0x1000, 0x04);
      try {
        int n = (int)SendMessage(tb, 0x0418, IntPtr.Zero, IntPtr.Zero);   // TB_BUTTONCOUNT
        var btn = new byte[32]; var data = new byte[16]; var txt = new byte[1024]; UIntPtr rd;
        for (int i = 0; i < n; i++) {
          SendMessage(tb, 0x0417, (IntPtr)i, mem);                          // TB_GETBUTTON -> TBBUTTON (x64: 32 bytes)
          ReadProcessMemory(proc, mem, btn, (UIntPtr)32, out rd);
          int idCmd = BitConverter.ToInt32(btn, 4);
          byte state = btn[8];
          if ((state & 0x08) != 0) continue;                                // TBSTATE_HIDDEN
          var dwData = (IntPtr)BitConverter.ToInt64(btn, 16);
          if (dwData == IntPtr.Zero || !ReadProcessMemory(proc, dwData, data, (UIntPtr)16, out rd)) continue;
          var owner = (IntPtr)BitConverter.ToInt64(data, 0);                // TRAYDATA.hwnd
          uint pid; GetWindowThreadProcessId(owner, out pid);
          if (pid == 0 || pid == epid || !seen.Add(pid)) continue;          // Explorer's own icons (volume, network...) aren't apps
          int len = (int)SendMessage(tb, 0x044B, (IntPtr)idCmd, mem + 64);  // TB_GETBUTTONTEXTW = tooltip
          string tip = "";
          if (len > 0 && ReadProcessMemory(proc, mem + 64, txt, (UIntPtr)Math.Min(1000, len * 2), out rd)) tip = Encoding.Unicode.GetString(txt, 0, Math.Min(1000, len * 2));
          string exe = "", path = "";
          try { var p = System.Diagnostics.Process.GetProcessById((int)pid); exe = p.ProcessName + ".exe"; try { path = p.MainModule.FileName; } catch { } } catch { }
          list.Add(new Dictionary<string, object> { { "pid", pid }, { "exe", exe }, { "path", path }, { "tip", tip.Split('\n')[0].Trim() } });
        }
      } finally { VirtualFreeEx(proc, mem, UIntPtr.Zero, 0x8000); CloseHandle(proc); }
    }
    return list;
  }

  static object Handle(string cmd, object arg) {
    switch (cmd) {
      case "vol": return VolState();
      case "setvol": { var v = Vol(); v.SetMasterVolumeLevelScalar((float)Math.Max(0, Math.Min(1, Convert.ToDouble(arg))), Guid.Empty); v.SetMute(false, Guid.Empty); return VolState(); }
      case "mute": { var v = Vol(); bool m; v.GetMute(out m); v.SetMute(!m, Guid.Empty); return VolState(); }
      case "media": return Media();
      case "net": return Net();
      case "tray": return Tray();
      case "apps": return Apps((string)arg);
      case "icon": {
        var a = (Dictionary<string, object>)arg; var o = (string)a["out"];
        if (!File.Exists(o)) SaveIcon((string)a["path"], 96, o);
        return o;
      }
    }
    throw new Exception("unknown command " + cmd);
  }

  [STAThread]
  static void Main() {
    var utf8 = new UTF8Encoding(false);
    var input = new StreamReader(Console.OpenStandardInput(), utf8);
    var output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true };
    var json = new JavaScriptSerializer();
    var lastTrim = DateTime.Now;
    string line;
    while ((line = input.ReadLine()) != null) {   // null: Dusk exited
      object id = 0; Dictionary<string, object> res;
      try {
        var req = json.Deserialize<Dictionary<string, object>>(line);
        id = req["id"];
        object arg; req.TryGetValue("arg", out arg);
        res = new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", Handle((string)req["cmd"], arg) } };
      } catch (Exception e) {
        var inner = e is AggregateException ? e.InnerException : e;
        res = new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", inner.Message } };
      }
      output.WriteLine(json.Serialize(res));
      if ((DateTime.Now - lastTrim).TotalSeconds > 60) {   // hand back memory we're not using
        GC.Collect(); EmptyWorkingSet(System.Diagnostics.Process.GetCurrentProcess().Handle); lastTrim = DateTime.Now;
      }
    }
  }
}
