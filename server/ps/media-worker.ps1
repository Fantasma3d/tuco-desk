# Tuco Desk - worker "tocando agora"
# Le os controles de midia do Windows (SMTC) e imprime uma linha JSON quando algo muda (ou a cada 5 s).
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  Add-Type -AssemblyName System.Drawing
  try { Add-Type -AssemblyName PresentationCore } catch { }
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
  $script:coverType = [string]$st.ContentType; $script:coverSize = [long]$st.Size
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
  $md5 = [System.Security.Cryptography.MD5]::Create()
  $script:coverHash = [Convert]::ToBase64String($md5.ComputeHash($bytes))
  try {
    $img = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (,$bytes)))
    $side = [math]::Min($img.Width, $img.Height)
    $bmp = New-Object System.Drawing.Bitmap 300, 300
    $g = [System.Drawing.Graphics]::FromImage($bmp); $g.InterpolationMode = 'HighQualityBicubic'
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, 300, 300), [int](($img.Width - $side) / 2), [int](($img.Height - $side) / 2), $side, $side, 'Pixel')
    $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $g.Dispose(); $bmp.Dispose(); $img.Dispose()
    return [Convert]::ToBase64String($ms.ToArray())
  } catch {
    $script:coverErr = 'img: ' + $_.Exception.Message
    # 2a tentativa: decodificador do WPF (abre JPEG CMYK e outros que o GDI+ recusa)
    try {
      $dec = [System.Windows.Media.Imaging.BitmapDecoder]::Create((New-Object System.IO.MemoryStream (,$bytes)), 'PreservePixelFormat', 'OnLoad')
      $f = $dec.Frames[0]
      $side = [math]::Min($f.PixelWidth, $f.PixelHeight)
      $crop = New-Object System.Windows.Media.Imaging.CroppedBitmap $f, (New-Object System.Windows.Int32Rect ([int](($f.PixelWidth - $side) / 2)), ([int](($f.PixelHeight - $side) / 2)), $side, $side)
      $k = 300.0 / $side
      $sc = New-Object System.Windows.Media.Imaging.TransformedBitmap $crop, (New-Object System.Windows.Media.ScaleTransform $k, $k)
      $rgb = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap $sc, ([System.Windows.Media.PixelFormats]::Bgr24), $null, 0
      $enc = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder; $enc.QualityLevel = 88
      $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rgb))
      $ms = New-Object System.IO.MemoryStream; $enc.Save($ms)
      $script:coverErr = ''
      return [Convert]::ToBase64String($ms.ToArray())
    } catch { $script:coverErr += ' | wpf: ' + $_.Exception.Message }
    # formato que nenhum dos dois abre (ex.: WebP): manda o arquivo original, o celular decodifica sozinho
    if ($bytes.Length -le 400KB) { return [Convert]::ToBase64String($bytes) }
    return $null
  }
}

# comandos do servidor (ex.: pular para um momento da musica) chegam pelo stdin, lidos sem travar o loop
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
$readTask = $stdin.ReadLineAsync()

# posicao "agora": o SMTC informa a posicao do ultimo update do app; soma o tempo desde entao se estiver tocando
function Now-Pos($tl, $playing) {
  $pos = $tl.Position.TotalSeconds
  if ($playing -and $tl.LastUpdatedTime.Year -gt 2000) {
    $pos += ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds
  }
  $dur = ($tl.EndTime - $tl.StartTime).TotalSeconds
  if ($dur -gt 0) { $pos = [math]::Min([math]::Max($pos, 0), $dur) }
  return $pos
}

$lastKey = ''; $lastCover = $null; $coverKey = ''; $coverSent = ''; $tries = @{}; $nextTry = @{}; $tick = 0
$lastHash = ''; $lastAlbum = $null
$lastPos = 0.0; $lastEmitAt = [DateTimeOffset]::Now; $lastPlaying = $false
while ($true) {
  try {
    # --- comandos ---
    while ($readTask.IsCompleted) {
      $line = $readTask.Result
      if ($null -eq $line) { exit 0 }
      $readTask = $stdin.ReadLineAsync()
      try {
        $c = $line | ConvertFrom-Json
        $cur = $mgr.GetCurrentSession()
        if ($c.op -eq 'probeCover') {
          # diagnostico: tenta ler a capa da musica atual agora e conta o que aconteceu
          if (-not $cur) { Emit @{ id = $c.id; ok = $true; probe = @{ sessao = 'nenhuma' } } }
          else {
            $pp = Await ($cur.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $sk = $cur.SourceAppUserModelId + '|' + $pp.Title + '|' + $pp.Artist
            $script:coverType = ''; $script:coverSize = 0; $script:coverHash = ''
            $t0 = [DateTime]::UtcNow; $got = $null; try { $got = Get-Cover $pp.Thumbnail } catch { $script:coverErr = 'excecao: ' + $_.Exception.Message }
            Emit @{ id = $c.id; ok = $true; probe = @{
              app = [string]$cur.SourceAppUserModelId; title = [string]$pp.Title; artist = [string]$pp.Artist; album = [string]$pp.AlbumTitle
              temThumbnail = [bool]$pp.Thumbnail; tipo = $script:coverType; bytes = $script:coverSize
              capaOk = [bool]$got; capaBase64 = $(if ($got) { $got.Length } else { 0 }); erro = $script:coverErr
              ms = [int]([DateTime]::UtcNow - $t0).TotalMilliseconds
              tentativas = [int]$tries[$sk]; capaEnviadaDestaMusica = ($coverKey -eq $sk); hash = $script:coverHash; hashAnterior = $lastHash } }
          }
        } elseif ($c.op -eq 'seek' -and $cur) {
          $ticks = [long]([double]$c.value * 10000000)
          $ok = Await ($cur.TryChangePlaybackPositionAsync($ticks)) ([bool])
          Emit @{ id = $c.id; ok = [bool]$ok; seek = $true }
          $lastKey = ''   # forca mandar o estado novo ja
        } else { Emit @{ id = $c.id; ok = $false; error = 'sem sessao de midia' } }
      } catch { Emit @{ id = $null; ok = $false; error = [string]$_.Exception.Message } }
    }

    $s = $mgr.GetCurrentSession()
    if (-not $s) {
      if ($lastKey -ne 'none' -or $tick % 15 -eq 0) { Emit @{ playing = $false; none = $true }; $lastKey = 'none' }
    } else {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $pb = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
      $songKey = $s.SourceAppUserModelId + '|' + $p.Title + '|' + $p.Artist
      # a capa as vezes chega depois do titulo (ou nem vem no comeco): tenta rapido por ~2 s e depois a cada 2 s, por ~40 s
      $now = [DateTime]::UtcNow
      if ($songKey -ne $coverKey -and $tries[$songKey] -lt 25 -and (-not $nextTry[$songKey] -or $now -ge $nextTry[$songKey])) {
        $n = 1 + [int]$tries[$songKey]; $tries[$songKey] = $n
        $nextTry[$songKey] = $now.AddMilliseconds($(if ($n -lt 6) { 300 } else { 2000 }))
        $c = $null; $script:coverHash = ''; try { $c = Get-Cover $p.Thumbnail } catch { $c = $null }
        # mesma imagem da musica anterior, mas de outro album = o app ainda nao trocou a capa; espera mais um pouco
        $stale = $c -and $lastHash -and $script:coverHash -eq $lastHash -and [string]$p.AlbumTitle -ne $lastAlbum -and $n -lt 10
        if ($c -and -not $stale) { $lastCover = $c; $coverKey = $songKey; $lastHash = $script:coverHash; $lastAlbum = [string]$p.AlbumTitle }
        elseif ($stale) { $script:coverErr = 'capa ainda da musica anterior' }
      }
      if ($tries.Count -gt 200) { $tries = @{}; $nextTry = @{} }
      if ($coverKey -eq $songKey) { $curCover = $lastCover; $curCoverId = $songKey } else { $curCover = ''; $curCoverId = 'none|' + $songKey }
      $status = [string]$pb.PlaybackStatus
      $playing = ($status -eq 'Playing')
      $key = $songKey + '|' + $status
      $newCover = ($curCoverId -ne $coverSent)
      $pos = Now-Pos $tl $playing
      # onde a barra deveria estar se ninguem mexeu; diferenca > 1,5 s = alguem pulou a musica no PC
      $expected = $lastPos
      if ($lastPlaying) { $expected += ([DateTimeOffset]::Now - $lastEmitAt).TotalSeconds }
      $jumped = [math]::Abs($pos - $expected) -gt 1.5
      if ($key -ne $lastKey -or $newCover -or $jumped -or $tick % 9 -eq 0) {
        $o = @{
          app = [string]$s.SourceAppUserModelId; title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle
          playing = $playing; status = $status
          pos = [math]::Round($pos, 2); dur = [math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 1)
          canSeek = [bool]$pb.Controls.IsPlaybackPositionEnabled
        }
        # a capa so vai quando muda (economiza banda); musica nova sem capa manda cover = ''
        if ($newCover) { $o.cover = $curCover; $coverSent = $curCoverId; if (-not $curCover -and $script:coverErr) { $o.coverErr = $script:coverErr } }
        Emit $o; $lastKey = $key
        $lastPos = $pos; $lastEmitAt = [DateTimeOffset]::Now; $lastPlaying = $playing
      }
    }
  } catch { Emit @{ error = [string]$_.Exception.Message } }
  $tick++
  Start-Sleep -Milliseconds 300
}
