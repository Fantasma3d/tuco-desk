<div align="center">

# Tuco Desk

**Turn a spare Android phone into a desk control panel for your Windows PC.**

Master and per-app volume, media controls with album art, a system-wide equalizer, a live NVIDIA GPU monitor and a to-do list. All over the USB cable, with no USB debugging and no ADB.

[![Download APK](https://img.shields.io/github/v/release/Fantasma3d/tuco-desk?label=download%20APK&logo=android&color=a855f7)](https://github.com/Fantasma3d/tuco-desk/releases/latest)
[![Tests](https://github.com/Fantasma3d/tuco-desk/actions/workflows/testes.yml/badge.svg)](https://github.com/Fantasma3d/tuco-desk/actions/workflows/testes.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Windows 10/11](https://img.shields.io/badge/PC-Windows%2010%2F11-0078d4?logo=windows)
![Android 8+](https://img.shields.io/badge/phone-Android%208%2B-3ddc84?logo=android&logoColor=white)

<img src="docs/img/banner.jpg" alt="Tuco Desk screens: dashboard with GPU and tasks, now playing, per-app volume, and settings with the equalizer" width="900">

🇧🇷 [Resumo em português](#português)

</div>

## Features

| | |
|---|---|
| 🎚️ **Volume** | Exact master volume plus a separate slider for every app playing sound (Chrome, Spotify, Discord...). |
| 🎵 **Now playing** | Album art, title, artist and progress bar from any player Windows knows about. Play, pause, skip, and tap the bar to seek. |
| 🎛️ **Equalizer** | 6 bands (60 Hz to 10 kHz) with presets, applied to the whole PC through [Equalizer APO](https://sourceforge.net/projects/equalizerapo/). |
| 📊 **GPU monitor** | Usage, power draw in watts, temperature and VRAM for NVIDIA cards, with live sparklines. |
| ✅ **To-do list** | A simple task list, stored on the PC. |
| 🖥️ **PC window** | A settings window on the PC (double-click the tray icon): connection status, pairing code, paired phones, start with Windows. |
| 🕹️ **Button box** | Reads an Arduino button box over USB serial and maps each button or switch to a key (with Ctrl/Shift/Alt), a media key, or the microphone (toggle, push to talk, mute while on). |
| ⚙️ **Settings** | Themes (Glass, AMOLED, Graphite), accent color, continuous G2 corners like iOS, blurred album art backdrop, and performance options (blur, animations, battery saver). |
| 🔌 **Just the cable** | The phone talks to the PC over the **USB tethering** network. No Wi-Fi, no USB debugging, no ADB. |
| 🌑 **Built to stay on** | Dark glass look, screen always on, automatic brightness from the light sensor, and care for AMOLED burn-in. |

## Installation

You need a PC running **Windows 10 or 11** and a phone running **Android 8 or newer**, plus a USB cable.

### 1. On the PC

1. Install [Node.js](https://nodejs.org) (LTS, version 20 or newer).
2. From the [releases](https://github.com/Fantasma3d/tuco-desk/releases), download the newest **`TucoDesk-PC-*-instalador.exe`** (releases named *Tuco Desk para PC*) and run it. It installs for your user only, no admin needed.
3. Tuco Desk opens its window and puts a **T** icon in the system tray next to the clock. Closing the window keeps it running in the tray; **Sair** in the tray menu really quits.
4. The first time, Windows Firewall asks whether to allow Node.js: allow it on **both private and public networks** (the tethering network usually shows up as public).

It starts with Windows (hidden in the tray). You can turn that off in **Opções**. The installer is not code-signed yet, so Windows SmartScreen may ask you to click **More info › Run anyway**.

<details><summary>Without the installer</summary>

Download **Source code (zip)**, extract it to a permanent folder and double-click **`Iniciar-Tuco.bat`**. This runs the same server with a PowerShell tray icon; the window then opens in Edge's app mode.
</details>

### 2. On the phone

1. Download **`TucoDesk-*.apk`** from the [latest release](https://github.com/Fantasma3d/tuco-desk/releases/latest) and install it (Android will ask you to allow installs from unknown sources).
2. Plug the phone into the PC and turn on **Settings › Connections › Mobile Hotspot and Tethering › USB tethering** (the exact name varies by brand).
3. Open Tuco Desk. It finds the PC by itself and asks for a **4-digit code**: double-click the tray icon to open the PC window, where the code is shown.

That's it. The pairing is saved, so next time the panel opens straight away.

## Button box

If you have an Arduino button box (Nano firmware that prints a line like `0,1,0,0,0,0,0,0,0` with 9 inputs over serial at 9600 baud), Tuco Desk finds it on its own (official Arduino, CH340, FTDI or CP210x USB chips) and reconnects when the cable comes back. Open the PC window, go to **Button box**, and pick what each input does. Pressing a button lights up its row, and changes are saved immediately to `%LOCALAPPDATA%\TucoDesk\buttonbox.json`.

Keys are sent by scan code, which is how games like Euro Truck Simulator 2 read the keyboard. Only one program can open the serial port, so close the Arduino IDE serial monitor (or any older reader) while Tuco Desk is using the box.

## Equalizer

Windows has no built-in system-wide equalizer, so Tuco Desk uses **Equalizer APO** (free and open source), which hooks into the Windows audio path. The app writes a `tuco-desk.txt` file to Equalizer APO's `config` folder and adds an `Include: tuco-desk.txt` line to `config.txt`. Equalizer APO reloads it on its own, so the sound changes instantly, and the preamp is calculated so it never clips.

1. Install [Equalizer APO](https://sourceforge.net/projects/equalizerapo/). In the **Configurator** window, tick the headphones or speakers you use. Restart the PC.
2. In the phone's **Ajustes** (Settings) tab, turn the equalizer on. If Windows won't let it write to the folder, tap **Liberar** (Allow) and confirm the prompt on the PC (only once).

## Tray menu

Right-click the **T** icon:

- **Pairing code** to connect a new phone
- **Pause / resume** the server
- **Start with Windows** (toggle)
- **Unpair phones**
- **Open log** (`%LOCALAPPDATA%\TucoDesk\servidor.log`)
- **Quit**

The menu and the phone UI are in Portuguese for now.

## Troubleshooting

<details>
<summary><b>The phone can't find the PC</b></summary>

- Check that USB tethering is on (the PC should show a new network connection).
- Make sure the Tuco icon is in the tray and not paused.
- Allow Node.js in Windows Firewall on **public** networks too: *Control Panel › Windows Defender Firewall › Allow an app*.
</details>

<details>
<summary><b>"Node.js não encontrado" (Node.js not found)</b></summary>

Install Node.js LTS from [nodejs.org](https://nodejs.org) and run `Iniciar-Tuco.bat` again.
</details>

<details>
<summary><b>The GPU monitor is empty</b></summary>

The monitor uses `nvidia-smi`, which ships with the NVIDIA driver. AMD and Intel GPUs aren't supported yet.
</details>

<details>
<summary><b>The equalizer doesn't change the sound</b></summary>

Open Equalizer APO's **Configurator** (there's a button for it in the Ajustes tab), tick the device you're listening on, and restart the PC.
</details>

## How it works

```
 Android phone                            Windows PC
┌──────────────────┐   USB tethering    ┌───────────────────────────────┐
│ Tuco Desk app    │ ◄────────────────► │ Node.js server (port 8770)    │
│ (full-screen     │  HTTP + SSE        │  ├─ volume: Core Audio (PS)   │
│  WebView, screen │  UDP discovery     │  ├─ media: SMTC (PS)          │
│  always on)      │  (port 8771)       │  ├─ EQ: Equalizer APO config  │
└──────────────────┘                    │  ├─ GPU: nvidia-smi           │
                                        │  └─ tray icon (PS)            │
                                        └───────────────────────────────┘
```

- **`server/`**: a Node.js server with **zero dependencies**. It only accepts connections from the PC itself and from private networks, and each phone has to pair once with the 4-digit code (it then gets a token).
- **`server/ps/`**: PowerShell workers for Windows audio (Core Audio, falling back to `IChannelAudioVolume` on Windows 11 builds that don't expose `ISimpleAudioVolume`), media keys and now playing (SMTC).
- **`server/eq.js`**: writes the equalizer settings for Equalizer APO.
- **`public/`**: the UI shown on the phone (plain HTML, CSS and JS).
- **`android/`**: a lightweight Java Android app (WebView) that discovers the PC, keeps the pairing and keeps the screen on.
- **`tray/`**: the Windows tray icon that runs the server in the background.

## Development

```bash
npm start   # outside Windows it runs in mock mode: open http://localhost:8770
npm test
```

The APK is built by GitHub Actions (`.github/workflows/apk.yml`) on every push to `main` that touches `android/`, and published as a release. The signing key is not in the repository: the workflow reads the `TUCO_KEYSTORE_B64` and `TUCO_KEY_PASSWORD` secrets. On forks without those secrets, the APK is signed with the debug key.

Contributions are welcome: open an issue or a pull request.

## License

[MIT](LICENSE) © Fantasma3d

---

<a id="português"></a>

## 🇧🇷 Português

O **Tuco Desk** transforma um celular Android parado na gaveta num painel de controle de mesa para o seu PC com Windows: volume geral e por app, controle de mídia com a capa da música, equalizador de 6 bandas para o PC inteiro (via Equalizer APO), monitor da GPU NVIDIA e lista de tarefas. O celular conversa com o PC pelo **tethering USB**, então não precisa de Wi-Fi, depuração USB nem ADB. A interface é em português.

**Como instalar:** no PC, instale o [Node.js LTS](https://nodejs.org), baixe o **Source code (zip)** da [última release](https://github.com/Fantasma3d/tuco-desk/releases/latest), extraia e dê dois cliques em `Iniciar-Tuco.bat` (aparece um ícone **T** na bandeja; libere o Node.js no Firewall em redes públicas também). No celular, instale o `TucoDesk-*.apk` da mesma release, ligue a **Ancoragem USB** e abra o app. Ele acha o PC sozinho e pede o código de 4 dígitos que aparece quando você clica duas vezes no ícone da bandeja.

Para usar o equalizador, instale o [Equalizer APO](https://sourceforge.net/projects/equalizerapo/), marque seu fone ou caixa no Configurator, reinicie o PC e ligue o equalizador na aba **Ajustes**.
