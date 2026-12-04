# Tuco Desk - worker so para teclas de midia (fica livre, responde na hora)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TucoKeys {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Press(byte vk) { keybd_event(vk, 0, 1, UIntPtr.Zero); keybd_event(vk, 0, 3, UIntPtr.Zero); }
}
"@
$MediaKeys = @{ playpause = 0xB3; next = 0xB0; prev = 0xB1; stop = 0xB2 }
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $c = $line | ConvertFrom-Json; $id = $c.id
    if (-not $MediaKeys.ContainsKey([string]$c.key)) { throw "tecla desconhecida" }
    [TucoKeys]::Press([byte]$MediaKeys[[string]$c.key])
    [Console]::Out.WriteLine('{"id":' + [int]$id + ',"ok":true}')
  } catch {
    [Console]::Out.WriteLine((@{ id = $id; ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
