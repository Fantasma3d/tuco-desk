# Tuco Desk - icone na bandeja do Windows: roda o servidor escondido, mostra o codigo de pareamento,
# pausa/retoma, liga/desliga "iniciar com o Windows" e fecha tudo direitinho.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Root = Split-Path -Parent $PSScriptRoot          # pasta do Tuco (tray.ps1 fica em \tray)
$DataDir = Join-Path $env:LOCALAPPDATA 'TucoDesk'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$LogFile = Join-Path $DataDir 'servidor.log'
$Port = 8770
$Base = "http://localhost:$Port"

# so uma copia por vez
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\TucoDeskTray', [ref]$created)
if (-not $created) {
  [System.Windows.Forms.MessageBox]::Show('O Tuco Desk já está rodando. Procure o ícone perto do relógio.', 'Tuco Desk') | Out-Null
  exit 0
}

# ---------- icone desenhado na hora (T verde num quadrado escuro arredondado) ----------
function New-TucoIcon([string]$color) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 9; $path.AddArc(1, 1, $r * 2, $r * 2, 180, 90); $path.AddArc(30 - $r * 2, 1, $r * 2, $r * 2, 270, 90)
  $path.AddArc(30 - $r * 2, 30 - $r * 2, $r * 2, $r * 2, 0, 90); $path.AddArc(1, 30 - $r * 2, $r * 2, $r * 2, 90, 90); $path.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 18, 18, 22))), $path)
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))
  $g.FillRectangle($brush, 8, 8, 16, 4)
  $g.FillRectangle($brush, 14, 8, 4, 16)
  $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$IconOn = New-TucoIcon '#4AAA88'
$IconOff = New-TucoIcon '#777777'

# ---------- servidor ----------
$script:proc = $null
$script:paused = $false
$script:wantRunning = $true

function Find-Node {
  $c = Get-Command node -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe")) {
    if (Test-Path $p) { return $p }
  }
  return $null
}

function Start-Server {
  if ($script:proc -and -not $script:proc.HasExited) { return }
  $node = Find-Node
  if (-not $node) {
    $tray.ShowBalloonTip(8000, 'Tuco Desk', 'Node.js não encontrado. Instale em nodejs.org.', 'Error'); return
  }
  if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Remove-Item $LogFile -Force }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = '"' + (Join-Path $Root 'server\index.js') + '"'
  $psi.WorkingDirectory = $Root
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['TUCO_LOG'] = $LogFile   # o proprio servidor escreve o log
  $p = [System.Diagnostics.Process]::Start($psi)
  $script:proc = $p
}

function Stop-Server {
  $script:wantRunning = $false
  if (-not $script:proc -or $script:proc.HasExited) { return }
  # pede para o servidor fechar sozinho (ele fecha os ajudantes: PowerShell, nvidia-smi)
  try { Invoke-RestMethod -Method Post -Uri "$Base/api/local/quit" -ContentType 'application/json' -Body '{}' -TimeoutSec 2 | Out-Null } catch {}
  if (-not $script:proc.WaitForExit(3000)) {
    # nao fechou: encerra ele e os filhos
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($script:proc.Id)" | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
    try { $script:proc.Kill() } catch {}
  }
}

function Get-Status {
  try { return Invoke-RestMethod -Uri "$Base/api/local/status" -TimeoutSec 1 } catch { return $null }
}

# ---------- iniciar com o Windows (atalho na pasta Inicializar) ----------
$StartupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Tuco Desk.lnk'
$Launcher = Join-Path $Root 'Tuco Desk.vbs'
function Get-Autostart { return (Test-Path $StartupLnk) }
function Set-Autostart([bool]$on) {
  if ($on) {
    $sh = New-Object -ComObject WScript.Shell
    $l = $sh.CreateShortcut($StartupLnk)
    $l.TargetPath = "$env:WINDIR\System32\wscript.exe"
    $l.Arguments = '"' + $Launcher + '"'
    $l.WorkingDirectory = $Root
    $l.Description = 'Tuco Desk'
    $l.Save()
  } elseif (Test-Path $StartupLnk) { Remove-Item $StartupLnk -Force }
}

# ---------- janela do Tuco (pagina do servidor numa janela do Edge sem barra de endereco) ----------
function Open-Window {
  $url = "$Base/desk.html"
  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($edge) {
    # perfil proprio: a janela abre separada, lembra o tamanho e nao mistura com o Edge do dia a dia
    $prof = Join-Path $DataDir 'janela'
    Start-Process -FilePath $edge -ArgumentList @("--app=$url", "--user-data-dir=`"$prof`"", '--window-size=1180,820', '--no-first-run', '--no-default-browser-check')
  } else { Start-Process $url }
}

# ---------- icone e menu ----------
$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $IconOn
$tray.Text = 'Tuco Desk'
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miStatus = $menu.Items.Add('Tuco Desk'); $miStatus.Enabled = $false
$miOpen = $menu.Items.Add('Abrir o Tuco Desk'); $miOpen.Font = New-Object System.Drawing.Font($miOpen.Font, [System.Drawing.FontStyle]::Bold)
$miCode = $menu.Items.Add('Código de pareamento: …')
[void]$menu.Items.Add('-')
$miPause = $menu.Items.Add('Pausar')
$miAuto = $menu.Items.Add('Iniciar com o Windows'); $miAuto.CheckOnClick = $false
$miForget = $menu.Items.Add('Desparear celulares')
$miLog = $menu.Items.Add('Abrir log')
[void]$menu.Items.Add('-')
$miQuit = $menu.Items.Add('Sair')
$tray.ContextMenuStrip = $menu

function Refresh-Menu {
  $miAuto.Checked = Get-Autostart
  if ($script:paused) {
    $miStatus.Text = 'Pausado'; $miPause.Text = 'Retomar'; $miCode.Visible = $false; $miOpen.Enabled = $false
    $tray.Icon = $IconOff; $tray.Text = 'Tuco Desk (pausado)'; return
  }
  $st = Get-Status
  $miPause.Text = 'Pausar'; $miCode.Visible = $true; $miOpen.Enabled = $true
  if ($st) {
    $n = [int]$st.clients
    $miStatus.Text = if ($n -gt 0) { "Rodando · $n celular(es) conectado(s)" } else { 'Rodando · nenhum celular conectado' }
    $miCode.Text = 'Código de pareamento: ' + $st.code
    $tray.Icon = $IconOn; $tray.Text = 'Tuco Desk' + $(if ($n -gt 0) { ' · conectado' } else { '' })
  } else {
    $miStatus.Text = 'Iniciando…'; $miCode.Text = 'Código de pareamento: …'
  }
}
$menu.add_Opening({ Refresh-Menu })

$miCode.add_Click({
  $st = Get-Status
  if ($st) { [System.Windows.Forms.MessageBox]::Show("Digite este código no app do celular:`n`n        $($st.code)", 'Tuco Desk - pareamento') | Out-Null }
})
$miPause.add_Click({
  if ($script:paused) { $script:paused = $false; $script:wantRunning = $true; Start-Server; $tray.ShowBalloonTip(2000, 'Tuco Desk', 'Retomado.', 'Info') }
  else { $script:paused = $true; Stop-Server; $tray.ShowBalloonTip(2000, 'Tuco Desk', 'Pausado. O celular fica esperando até você retomar.', 'Info') }
  Refresh-Menu
})
$miAuto.add_Click({ Set-Autostart (-not (Get-Autostart)); Refresh-Menu })
$miForget.add_Click({
  $r = [System.Windows.Forms.MessageBox]::Show('Apagar o pareamento de todos os celulares? Eles vão pedir o código de novo.', 'Tuco Desk', 'YesNo')
  if ($r -eq 'Yes') { try { Invoke-RestMethod -Method Post -Uri "$Base/api/local/forget" -ContentType 'application/json' -Body '{}' -TimeoutSec 2 | Out-Null } catch {} }
})
$miOpen.add_Click({ Open-Window })
$miLog.add_Click({ if (Test-Path $LogFile) { Start-Process notepad.exe $LogFile } })
$miQuit.add_Click({
  Stop-Server
  $tray.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})
# clique duplo no icone abre a janela
$tray.add_DoubleClick({ Open-Window })

# vigia: se o servidor cair sem ninguem pedir, sobe de novo
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 4000
$timer.add_Tick({
  if (-not $script:paused -and $script:wantRunning -and (-not $script:proc -or $script:proc.HasExited)) { Start-Server }
})
$timer.Start()

# primeira vez: liga o "iniciar com o Windows"
$firstRunFlag = Join-Path $DataDir 'bandeja-configurada'
if (-not (Test-Path $firstRunFlag)) {
  Set-Autostart $true
  Set-Content -Path $firstRunFlag -Value (Get-Date)
  $showFirst = $true
}

Start-Server
if ($showFirst) {
  $tray.ShowBalloonTip(8000, 'Tuco Desk', 'Rodando aqui perto do relógio. Clique com o botão direito para pausar, ver o código ou sair. Vai abrir junto com o Windows.', 'Info')
}

[System.Windows.Forms.Application]::Run()
$tray.Dispose()
$mutex.ReleaseMutex()
