# Tuco Desk - worker so para teclas (fica livre, responde na hora)
#   {"op":"media","key":"next"}           tecla de midia / volume
#   {"op":"key","vk":97,"down":true}      aperta ou solta uma tecla comum (por scan code, que e como os jogos leem)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TucoKeys {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint data; public uint flags; public uint time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  public static void Press(byte vk) { keybd_event(vk, 0, 1, UIntPtr.Zero); keybd_event(vk, 0, 3, UIntPtr.Zero); }

  // KEYEVENTF_EXTENDEDKEY 1, KEYUP 2, SCANCODE 8; MAPVK_VK_TO_VSC_EX 4 devolve 0xE0xx para teclas estendidas (setas etc.)
  public static int Key(int vk, bool down) {
    uint sc = MapVirtualKey((uint)vk, 4);
    INPUT[] i = new INPUT[1];
    i[0].type = 1;
    i[0].u.ki.wVk = 0;
    i[0].u.ki.wScan = (ushort)(sc & 0xFF);
    i[0].u.ki.dwFlags = 8u | (down ? 0u : 2u) | (((sc >> 8) == 0xE0 || (sc >> 8) == 0xE1) ? 1u : 0u);
    if ((sc & 0xFF) == 0) { i[0].u.ki.wVk = (ushort)vk; i[0].u.ki.dwFlags &= ~8u; } // sem scan code: manda pelo codigo virtual
    if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) != 1) return Marshal.GetLastWin32Error();
    return 0;
  }
}
"@
$MediaKeys = @{ playpause = 0xB3; next = 0xB0; prev = 0xB1; stop = 0xB2; volup = 0xAF; voldown = 0xAE; volmute = 0xAD }
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $c = $line | ConvertFrom-Json; $id = $c.id
    if ($c.op -eq 'key') {
      $vk = [int]$c.vk
      if ($vk -lt 1 -or $vk -gt 254) { throw "tecla invalida" }
      $err = [TucoKeys]::Key($vk, [bool]$c.down)
      if ($err -ne 0) { throw "SendInput falhou (erro $err)" }
    } else {
      if (-not $MediaKeys.ContainsKey([string]$c.key)) { throw "tecla desconhecida" }
      [TucoKeys]::Press([byte]$MediaKeys[[string]$c.key])
    }
    [Console]::Out.WriteLine('{"id":' + [int]$id + ',"ok":true}')
  } catch {
    [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
