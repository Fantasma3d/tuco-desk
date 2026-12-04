# Tuco Desk - worker "tocando agora"
# Le os controles de midia do Windows (SMTC) e imprime uma linha JSON quando algo muda (ou a cada 5 s).
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  Add-Type -AssemblyName System.Drawing
  $asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Await($op, [Type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(4000); $task.Result }
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  if (-not $mgr) { throw 'SMTC indisponivel' }
} catch { Emit @{ error = [string]$_.Exception.Message }; exit 1 }

# capa: recorta quadrado, reduz para 300x300 JPEG e devolve base64
function Get-Cover($thumb) {
  $script:coverErr = ''
  if (-not $thumb) { $script:coverErr = 'sem thumbnail'; return $null }
  $st = Await ($thumb.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  if (-not $st -or $st.Size -eq 0) { $script:coverErr = 'stream vazio'; return $null }
  $bytes = $null
  # 1a tentativa: converter para Stream do .NET; 2a: DataReader (o PowerShell recusa em alguns PCs)
  try {
    # via reflexao: o PowerShell nao reconhece o objeto WinRT como IInputStream, mas o .NET faz o cast na chamada
    $m = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
    $net = $m.Invoke($null, @($st))
    $mem = New-Object System.IO.MemoryStream; $net.CopyTo($mem); $bytes = $mem.ToArray()
  } catch { $bytes = $null; $script:coverErr = 'A: ' + $_.Exception.Message }
  if (-not $bytes -or $bytes.Length -eq 0) {
    try {
      $n = [uint32]$st.Size
      $ctor = [Windows.Storage.Streams.DataReader].GetConstructor([Type[]]@([Windows.Storage.Streams.IInputStream]))
      $rd = $ctor.Invoke(@($st))
      [void](Await ($rd.LoadAsync($n)) ([uint32]))
      $bytes = New-Object byte[] $n; $rd.ReadBytes($bytes)
    } catch { $bytes = $null; $script:coverErr += ' | B: ' + $_.Exception.Message }
  }
  if (-not $bytes -or $bytes.Length -eq 0) { return $null }
  try {
    $img = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (,$bytes)))
    $side = [math]::Min($img.Width, $img.Height)
    $bmp = New-Object System.Drawing.Bitmap 300, 300
    $g = [System.Drawing.Graphics]::FromImage($bmp); $g.InterpolationMode = 'HighQualityBicubic'
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, 300, 300), [int](($img.Width - $side) / 2), [int](($img.Height - $side) / 2), $side, $side, 'Pixel')
    $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $g.Dispose(); $bmp.Dispose(); $img.Dispose()
    return [Convert]::ToBase64String($ms.ToArray())
  } catch { $script:coverErr = 'img: ' + $_.Exception.Message; return $null }
}

$lastKey = ''; $lastCover = $null; $coverKey = ''; $coverSent = ''; $tries = @{}; $tick = 0
while ($true) {
  try {
    $s = $mgr.GetCurrentSession()
    if (-not $s) {
      if ($lastKey -ne 'none' -or $tick % 15 -eq 0) { Emit @{ playing = $false; none = $true }; $lastKey = 'none' }
    } else {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $pb = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
      $songKey = $s.SourceAppUserModelId + '|' + $p.Title + '|' + $p.Artist
      if ($songKey -ne $coverKey -and $tries[$songKey] -lt 5) {
        $tries[$songKey] = 1 + [int]$tries[$songKey]
        $c = $null; try { $c = Get-Cover $p.Thumbnail } catch { $c = $null }
        if ($c) { $lastCover = $c; $coverKey = $songKey }
      }
      if ($tries.Count -gt 200) { $tries = @{} }
      if ($coverKey -eq $songKey) { $curCover = $lastCover; $curCoverId = $songKey } else { $curCover = ''; $curCoverId = 'none|' + $songKey }
      $status = [string]$pb.PlaybackStatus
      $key = $songKey + '|' + $status
      $newCover = ($curCoverId -ne $coverSent)
      if ($key -ne $lastKey -or $newCover -or $tick % 15 -eq 0) {
        $o = @{
          app = [string]$s.SourceAppUserModelId; title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle
          playing = ($status -eq 'Playing'); status = $status
          pos = [math]::Round($tl.Position.TotalSeconds, 1); dur = [math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 1)
          at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
        }
        # a capa so vai quando muda (economiza banda); musica nova sem capa manda cover = ''
        if ($newCover) { $o.cover = $curCover; $coverSent = $curCoverId; if (-not $curCover -and $script:coverErr) { $o.coverErr = $script:coverErr } }
        Emit $o; $lastKey = $key
      }
    }
  } catch { Emit @{ error = [string]$_.Exception.Message } }
  $tick++
  Start-Sleep -Milliseconds 350
}
