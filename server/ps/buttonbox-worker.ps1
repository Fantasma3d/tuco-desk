# Tuco Desk - le a button box (Arduino Nano) pela porta serial.
# A Arduino manda uma linha com 9 valores (ex.: 0,1,0,0,0,0,0,0,0) a cada mudanca e a cada 200 ms.
# Este worker so le: manda {"status":...} quando a conexao muda e {"in":"010000000"} quando um botao muda.
# Quem decide o que cada botao faz e o servidor (server/buttonbox.js).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Baud = 9600
$Count = 9
# IDs USB comuns: Arduino oficial (2341), clones com CH340 (1A86), FTDI (0403), CP210x (10C4)
$Vids = @('VID_2341', 'VID_1A86', 'VID_0403', 'VID_10C4')

# se o servidor (pai) morrer sem avisar, este processo fecha sozinho e solta a porta da Arduino
$ParentId = 0
try { $ParentId = [int](Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId } catch { }
$script:lastCheck = [DateTime]::UtcNow
function Assert-Parent {
  if (-not $ParentId -or ([DateTime]::UtcNow - $script:lastCheck).TotalSeconds -lt 2) { return }
  $script:lastCheck = [DateTime]::UtcNow
  try { [void][System.Diagnostics.Process]::GetProcessById($ParentId) } catch { exit 0 }
}

function Out-Json($obj) { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress)); [Console]::Out.Flush() }

$script:lastStatus = ''
function Set-Status([string]$status, [string]$port, [string]$detail) {
  $key = "$status|$port|$detail"
  if ($key -eq $script:lastStatus) { return }
  $script:lastStatus = $key
  Out-Json @{ status = $status; port = $port; detail = $detail }
}

function Find-Arduino {
  $list = @()
  try { $list = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%)'" -ErrorAction Stop) } catch { }
  $seen = @()
  foreach ($d in $list) {
    if ($d.Name -notmatch '\((COM\d+)\)') { continue }
    $com = $Matches[1]; $seen += "$com [$($d.Name -replace '\s*\(COM\d+\)', '')]"
    $id = [string]$d.PNPDeviceID
    foreach ($v in $Vids) { if ($id -match $v) { return @{ port = $com; seen = $seen } } }
    if ($d.Name -match 'arduino|ch340|usb-serial') { return @{ port = $com; seen = $seen } }
  }
  return @{ port = $null; seen = $seen }
}

function Read-Box([string]$port) {
  $sp = New-Object System.IO.Ports.SerialPort $port, $Baud, 'None', 8, 'One'
  $sp.NewLine = "`n"
  $sp.ReadTimeout = 1500
  $sp.DtrEnable = $true   # a Nano reinicia ao abrir a porta (igual ao programa antigo)
  try {
    $sp.Open()
    Start-Sleep -Milliseconds 1800
    $sp.DiscardInBuffer()
    Set-Status 'connected' $port ''
    $prev = ''; $bad = 0; $silent = 0
    while ($true) {
      Assert-Parent
      $line = $null
      try { $line = $sp.ReadLine() } catch {
        $e = $_.Exception; while ($e.InnerException -and -not ($e -is [System.TimeoutException])) { $e = $e.InnerException }
        if (-not ($e -is [System.TimeoutException])) { throw }
        # a Arduino manda o estado a cada 200 ms; muito tempo calada = algo errado, reabre a porta
        if (++$silent -ge 3) { throw 'a Arduino parou de mandar dados' }
        continue
      }
      $silent = 0
      $vals = $line.Trim().Split(',')
      if ($vals.Count -ne $Count -or ($vals | Where-Object { $_ -ne '0' -and $_ -ne '1' })) {
        if (++$bad -eq 5) { Set-Status 'connected' $port "linha estranha: $($line.Trim()) (espero $Count valores; grave o firmware buttonbox_arduino.ino)" }
        continue
      }
      $bad = 0
      $bits = -join $vals
      if ($bits -ne $prev) { $prev = $bits; Out-Json @{ in = $bits } }
    }
  } finally {
    try { $sp.Close() } catch { }
    $sp.Dispose()
  }
}

Out-Json @{ ready = $true }
while ($true) {
  Assert-Parent
  $found = Find-Arduino
  if (-not $found.port) {
    Set-Status 'searching' '' (($found.seen -join ', '))
    Start-Sleep -Seconds 2
    continue
  }
  try {
    Read-Box $found.port
  } catch {
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    $msg = [string]$e.Message
    if ($e -is [System.UnauthorizedAccessException] -or $msg -match 'denied|negado') { Set-Status 'busy' $found.port '' }
    else { Set-Status 'error' $found.port $msg }
  }
  Start-Sleep -Seconds 2
}
