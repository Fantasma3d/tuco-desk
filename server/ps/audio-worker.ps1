# Tuco Desk - worker de audio (Windows Core Audio + teclas de midia)
# Le um comando JSON por linha no stdin e responde uma linha JSON no stdout.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8

Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace Tuco {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr notify);
    int UnregisterControlChangeNotify(IntPtr notify);
    int GetChannelCount(out int count);
    int SetMasterVolumeLevel(float levelDB, ref Guid ctx);
    int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
    int GetMasterVolumeLevel(out float levelDB);
    int GetMasterVolumeLevelScalar(out float level);
    int SetChannelVolumeLevel(int ch, float levelDB, ref Guid ctx);
    int SetChannelVolumeLevelScalar(int ch, float level, ref Guid ctx);
    int GetChannelVolumeLevel(int ch, out float levelDB);
    int GetChannelVolumeLevelScalar(int ch, out float level);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    int GetAudioSessionControl(IntPtr groupingParam, int flags, out IntPtr ctl);
    int GetSimpleAudioVolume(IntPtr groupingParam, int flags, out IntPtr vol);
    int GetSessionEnumerator(out IAudioSessionEnumerator list);
  }

  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    int GetCount(out int count);
    int GetSession(int index, out IAudioSessionControl2 session);
  }

  [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int GetState(out int state);
    int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    int SetDisplayName(string name, ref Guid ctx);
    int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    int SetIconPath(string path, ref Guid ctx);
    int GetGroupingParam(out Guid g);
    int SetGroupingParam(ref Guid g, ref Guid ctx);
    int RegisterAudioSessionNotification(IntPtr n);
    int UnregisterAudioSessionNotification(IntPtr n);
    int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
  }

  [ComImport, Guid("87CE5498-68D6-44E5-9215-6F75AB9BED46"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    int SetMasterVolume(float level, ref Guid ctx);
    int GetMasterVolume(out float level);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  [ComImport, Guid("1C158861-B533-4B30-B1CF-E853E51C59B8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IChannelAudioVolume {
    int GetChannelCount(out uint count);
    int SetChannelVolume(uint index, float level, ref Guid ctx);
    int GetChannelVolume(uint index, out float level);
  }

  // Volume de um app: usa ISimpleAudioVolume (o slider do Mixer); em alguns Windows 11 recentes
  // essa interface nao existe na sessao, entao cai para IChannelAudioVolume (mudo simulado com volume 0).
  class AppVol {
    public ISimpleAudioVolume simple; public IChannelAudioVolume chan;
    public float Get() {
      float v = 0;
      if (simple != null) { simple.GetMasterVolume(out v); return v; }
      uint n; chan.GetChannelCount(out n);
      for (uint i = 0; i < n; i++) { float c; chan.GetChannelVolume(i, out c); if (c > v) v = c; }
      return v;
    }
    public void Set(float v, ref Guid ctx) {
      if (simple != null) { simple.SetMasterVolume(v, ref ctx); return; }
      uint n; chan.GetChannelCount(out n);
      for (uint i = 0; i < n; i++) chan.SetChannelVolume(i, v, ref ctx);
    }
  }

  public class AppSession {
    public string id; public uint pid; public string name; public string title;
    public int volume; public bool muted; public bool active; public bool system; public string err; public string via;
  }

  public static class Audio {
    static Guid Ctx = Guid.Empty;
    static Guid IID_EndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
    static Guid IID_SessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
    static Guid IID_SimpleVolume = new Guid("87CE5498-68D6-44E5-9215-6F75AB9BED46");
    const int CLSCTX_ALL = 23;

    static IMMDevice Speakers() {
      IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
      IMMDevice dev;
      Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0, 1, out dev)); // eRender, eMultimedia
      return dev;
    }
    static IAudioEndpointVolume Endpoint() {
      object o; Guid iid = IID_EndpointVolume;
      Marshal.ThrowExceptionForHR(Speakers().Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o));
      return (IAudioEndpointVolume)o;
    }

    // O PowerShell roda em STA e, nesse modo, o Windows nao entrega ISimpleAudioVolume (E_NOINTERFACE).
    // Todo acesso ao Core Audio roda numa thread MTA.
    static T Mta<T>(Func<T> f) {
      if (Thread.CurrentThread.GetApartmentState() == ApartmentState.MTA) return f();
      T r = default(T); Exception err = null;
      Thread t = new Thread(() => { try { r = f(); } catch (Exception e) { err = e; } });
      t.SetApartmentState(ApartmentState.MTA); t.IsBackground = true;
      t.Start(); t.Join();
      if (err != null) throw err;
      return r;
    }

    public static int GetMaster() { return Mta(() => { float v; Endpoint().GetMasterVolumeLevelScalar(out v); return (int)Math.Round(v * 100); }); }
    public static bool GetMasterMute() { return Mta(() => { bool m; Endpoint().GetMute(out m); return m; }); }
    public static void SetMaster(int pct) {
      float v = Math.Max(0, Math.Min(100, pct)) / 100f;
      Mta(() => { Endpoint().SetMasterVolumeLevelScalar(v, ref Ctx); return 0; });
    }
    public static void SetMasterMute(bool m) { Mta(() => { Endpoint().SetMute(m, ref Ctx); return 0; }); }

    // microfone: o padrao do Windows (console) e o de comunicacao (Discord costuma usar este); muda os dois
    static IAudioEndpointVolume MicEndpoint(int role) {
      IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
      IMMDevice dev;
      if (en.GetDefaultAudioEndpoint(1, role, out dev) != 0 || dev == null) return null; // eCapture
      object o; Guid iid = IID_EndpointVolume;
      if (dev.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o) != 0) return null;
      return (IAudioEndpointVolume)o;
    }
    // set: -1 so le, 0 liga, 1 muta. Devolve -1 sem microfone, 0 ligado, 1 mudo
    public static int Mic(int set) {
      return Mta(() => {
        int r = -1;
        foreach (int role in new int[] { 0, 2 }) {
          IAudioEndpointVolume ep = MicEndpoint(role);
          if (ep == null) continue;
          if (set >= 0) ep.SetMute(set == 1, ref Ctx);
          if (r < 0) { bool m; ep.GetMute(out m); r = m ? 1 : 0; }
        }
        return r;
      });
    }

    static Dictionary<uint, float> FakeMute = new Dictionary<uint, float>();
    class ProcInfo { public string name; public string title; public DateTime at; }
    static Dictionary<uint, ProcInfo> Procs = new Dictionary<uint, ProcInfo>();

    static List<KeyValuePair<AppSession, AppVol>> Raw() {
      var list = new List<KeyValuePair<AppSession, AppVol>>();
      object o; Guid iid = IID_SessionManager2;
      Marshal.ThrowExceptionForHR(Speakers().Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o));
      IAudioSessionManager2 mgr = (IAudioSessionManager2)o;
      IAudioSessionEnumerator en; mgr.GetSessionEnumerator(out en);
      int n; en.GetCount(out n);
      for (int i = 0; i < n; i++) {
        IAudioSessionControl2 s; en.GetSession(i, out s);
        int state; s.GetState(out state);
        if (state == 2) continue; // expirada
        var a = new AppSession();
        s.GetProcessId(out a.pid);
        a.system = s.IsSystemSoundsSession() == 0;
        a.active = state == 1;
        string sid; s.GetSessionInstanceIdentifier(out sid); a.id = sid;
        string dn; s.GetDisplayName(out dn);
        a.name = a.system ? "Sons do sistema" : "";
        a.title = "";
        if (!a.system) {
          // nome do processo e titulo da janela ficam em cache (ler o executavel a cada chamada e lento)
          ProcInfo pi;
          if (!Procs.TryGetValue(a.pid, out pi) || (DateTime.UtcNow - pi.at).TotalSeconds > 4) {
            if (pi == null) pi = new ProcInfo();
            pi.at = DateTime.UtcNow;
            try {
              Process p = Process.GetProcessById((int)a.pid);
              if (pi.name == null) {
                pi.name = !string.IsNullOrEmpty(dn) && !dn.StartsWith("@") ? dn : p.ProcessName;
                try { if (!string.IsNullOrEmpty(p.MainModule.FileVersionInfo.FileDescription)) pi.name = p.MainModule.FileVersionInfo.FileDescription; } catch { }
              }
              pi.title = p.MainWindowTitle;
            } catch { if (pi.name == null) pi.name = string.IsNullOrEmpty(dn) ? ("PID " + a.pid) : dn; }
            Procs[a.pid] = pi;
            if (Procs.Count > 300) Procs.Clear();
          }
          a.name = pi.name; a.title = pi.title ?? "";
        }
        AppVol vol = new AppVol();
        vol.simple = s as ISimpleAudioVolume;
        if (vol.simple == null) vol.chan = s as IChannelAudioVolume;
        a.volume = -1;
        if (vol.simple != null) {
          a.via = "mixer";
          float v; vol.simple.GetMasterVolume(out v); a.volume = (int)Math.Round(v * 100);
          bool m; vol.simple.GetMute(out m); a.muted = m;
        } else if (vol.chan != null) {
          a.via = "canal";
          a.muted = FakeMute.ContainsKey(a.pid);
          a.volume = a.muted ? (int)Math.Round(FakeMute[a.pid] * 100) : (int)Math.Round(vol.Get() * 100);
        } else { a.err = "sem controle de volume"; vol = null; }
        list.Add(new KeyValuePair<AppSession, AppVol>(a, vol));
      }
      return list;
    }

    public static AppSession[] Sessions() {
      return Mta(() => {
        var outl = new List<AppSession>();
        foreach (var kv in Raw()) outl.Add(kv.Key);
        return outl.ToArray();
      });
    }

    // aplica em todas as sessoes do mesmo processo (Chrome costuma ter varias)
    public static int SetApp(uint pid, int pct, int mute) {
      return Mta(() => {
        int hits = 0;
        foreach (var kv in Raw()) {
          if (kv.Key.pid != pid || kv.Value == null) continue;
          AppVol vol = kv.Value;
          if (vol.simple != null) {
            if (pct >= 0) vol.simple.SetMasterVolume(Math.Max(0, Math.Min(100, pct)) / 100f, ref Ctx);
            if (mute >= 0) vol.simple.SetMute(mute == 1, ref Ctx);
          } else {
            bool isMuted = FakeMute.ContainsKey(pid);
            if (pct >= 0) {
              float v = Math.Max(0, Math.Min(100, pct)) / 100f;
              if (isMuted) FakeMute[pid] = v; else vol.Set(v, ref Ctx);
            }
            if (mute == 1 && !isMuted) { FakeMute[pid] = vol.Get(); vol.Set(0f, ref Ctx); }
            else if (mute == 0 && isMuted) { vol.Set(FakeMute[pid], ref Ctx); }
          }
          hits++;
        }
        if (mute == 0) FakeMute.Remove(pid);
        return hits;
      });
    }
  }

  public static class Keys {
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    const uint EXTENDED = 1, UP = 2;
    public static void Press(byte vk) {
      keybd_event(vk, 0, EXTENDED, UIntPtr.Zero);
      keybd_event(vk, 0, EXTENDED | UP, UIntPtr.Zero);
    }
  }
}
"@

$MediaKeys = @{ playpause = 0xB3; next = 0xB0; prev = 0xB1; stop = 0xB2 }

function State {
  $apps = @([Tuco.Audio]::Sessions() | ForEach-Object {
    @{ id = $_.id; pid = [int]$_.pid; name = $_.name; title = $_.title; volume = $_.volume; muted = $_.muted; active = $_.active; system = $_.system; err = $_.err; via = $_.via }
  })
  # um item por processo (o primeiro com volume legivel manda)
  $seen = @{}; $uniq = @()
  foreach ($a in ($apps | Sort-Object { $_.volume -lt 0 })) { if (-not $seen.ContainsKey($a.pid)) { $seen[$a.pid] = 1; $uniq += $a } }
  @{ master = [Tuco.Audio]::GetMaster(); muted = [Tuco.Audio]::GetMasterMute(); apps = $uniq }
}

[Console]::Out.WriteLine((@{ ready = $true } | ConvertTo-Json -Compress))
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $c = $line | ConvertFrom-Json
    $id = $c.id
    switch ($c.op) {
      'state'      { $r = State }
      'setMaster'  { [Tuco.Audio]::SetMaster([int]$c.value); $r = State }
      'muteMaster' { [Tuco.Audio]::SetMasterMute([bool]$c.value); $r = State }
      'setApp'     { [void][Tuco.Audio]::SetApp([uint32]$c.pid, [int]$c.value, -1); $r = State }
      'mic'        {
        $set = -1; if ($null -ne $c.value) { $set = [int][bool]$c.value }
        $m = [Tuco.Audio]::Mic($set); $r = @{ present = ($m -ge 0); muted = ($m -eq 1) }
      }
      'muteApp'    { [void][Tuco.Audio]::SetApp([uint32]$c.pid, -1, [int][bool]$c.value); $r = State }
      'media'      {
        if (-not $MediaKeys.ContainsKey([string]$c.key)) { throw "tecla desconhecida: $($c.key)" }
        [Tuco.Keys]::Press([byte]$MediaKeys[[string]$c.key]); $r = @{ ok = $true }
      }
      default      { throw "comando desconhecido: $($c.op)" }
    }
    [Console]::Out.WriteLine((@{ id = $id; ok = $true; result = $r } | ConvertTo-Json -Compress -Depth 5))
  } catch {
    [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
