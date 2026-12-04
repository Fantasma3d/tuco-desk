<div align="center">

# Tuco Desk

**Transforme um celular Android parado na gaveta num painel de controle de mesa para o seu PC com Windows.**

Volume geral e por app, controle de mídia com a capa da música, monitor da GPU NVIDIA e lista de tarefas, tudo pelo cabo USB, sem depuração USB e sem ADB.

[![Baixar APK](https://img.shields.io/github/v/release/Fantasma3d/tuco-desk?label=baixar%20APK&logo=android&color=a855f7)](https://github.com/Fantasma3d/tuco-desk/releases/latest)
[![Testes](https://github.com/Fantasma3d/tuco-desk/actions/workflows/testes.yml/badge.svg)](https://github.com/Fantasma3d/tuco-desk/actions/workflows/testes.yml)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)
![Windows 10/11](https://img.shields.io/badge/PC-Windows%2010%2F11-0078d4?logo=windows)
![Android 8+](https://img.shields.io/badge/celular-Android%208%2B-3ddc84?logo=android&logoColor=white)

<img src="docs/img/banner.jpg" alt="Telas do Tuco Desk: painel com GPU e tarefas, música tocando e volume por app" width="860">

[English summary below](#english)

</div>

## O que ele faz

| | |
|---|---|
| 🎚️ **Volume** | Volume geral exato e um controle separado para cada app que está tocando som (Chrome, Spotify, Discord...). |
| 🎵 **Tocando agora** | Capa, título, artista e barra de tempo de qualquer player que aparece no Windows. Tocar, pausar, avançar, voltar e tocar na barra para pular. |
| 📊 **Monitor da GPU** | Uso, consumo em watts, temperatura e VRAM de placas NVIDIA, com gráfico ao vivo. |
| ✅ **Tarefas** | Uma lista de afazeres simples, guardada no PC. |
| 🎛️ **Equalizador** | 6 bandas (60 Hz a 10 kHz) com presets, valendo para o som do PC inteiro via [Equalizer APO](https://sourceforge.net/projects/equalizerapo/). |
| ⚙️ **Ajustes** | Tema (Vidro, AMOLED, Grafite), cor de destaque, cantos G2 contínuos como no iOS e opções de desempenho (desfoque, animações, modo economia). |
| 🔌 **Só o cabo** | O celular conversa com o PC pela rede do **tethering USB**. Não precisa de Wi-Fi, depuração USB nem ADB. |
| 🌑 **Feito para ficar ligado** | Visual escuro de vidro, tela sempre acesa, brilho automático e cuidado com marcas em telas AMOLED. |

## Como instalar

Você precisa de um PC com **Windows 10 ou 11** e um celular **Android 8 ou mais novo** com cabo USB.

### 1. No PC

1. Instale o [Node.js](https://nodejs.org) (versão LTS, 20 ou mais nova).
2. Na [última release](https://github.com/Fantasma3d/tuco-desk/releases/latest), baixe o **Source code (zip)** e extraia numa pasta fixa (por exemplo `Documentos\TucoDesk`).
3. Dê dois cliques em **`Iniciar-Tuco.bat`**. O Tuco abre escondido, com um ícone **T** na bandeja, perto do relógio.
4. Na primeira vez o Firewall do Windows pergunta se pode liberar o Node.js: permita em **redes privadas e públicas** (a rede do tethering costuma aparecer como pública).

Ele se coloca sozinho para iniciar com o Windows. Dá para desligar isso no menu do ícone.

### 2. No celular

1. Baixe o **`TucoDesk-*.apk`** da [última release](https://github.com/Fantasma3d/tuco-desk/releases/latest) e instale (o Android vai pedir para permitir apps de fontes desconhecidas).
2. Ligue o celular no PC pelo cabo e ative **Configurações › Conexões › Ancoragem › Ancoragem USB** (o nome muda um pouco entre marcas).
3. Abra o Tuco Desk. Ele acha o PC sozinho e pede um **código de 4 dígitos**: clique duas vezes no ícone da bandeja para ver o código.

Pronto. O pareamento fica guardado, e da próxima vez o painel abre direto.

## Equalizador

O Windows não tem um equalizador para o som todo, então o Tuco Desk usa o **Equalizer APO** (grátis e de código aberto), que entra no caminho do áudio do Windows. O app escreve um arquivo `tuco-desk.txt` na pasta `config` do Equalizer APO e põe uma linha `Include: tuco-desk.txt` no `config.txt`. O Equalizer APO relê sozinho, então o som muda na hora, e o pré-ganho é calculado para nunca estourar.

1. Instale o [Equalizer APO](https://sourceforge.net/projects/equalizerapo/). Na janela **Configurator**, marque o fone ou caixa que você usa. Reinicie o PC.
2. Na aba **Ajustes** do celular, ligue o equalizador. Se o Windows não deixar escrever na pasta, toque em **Liberar** e confirme o aviso no PC (uma vez só).

## Menu da bandeja

Clique com o botão direito no ícone **T**:

- **Código de pareamento** para ligar um celular novo
- **Pausar / retomar** o servidor
- **Iniciar com o Windows** (liga e desliga)
- **Desparear celulares**
- **Abrir log** (`%LOCALAPPDATA%\TucoDesk\servidor.log`)
- **Sair**

## Problemas comuns

<details>
<summary><b>O celular não acha o PC</b></summary>

- Confira se a ancoragem USB está ligada (o PC deve mostrar uma conexão de rede nova).
- Veja se o ícone do Tuco está na bandeja e não está pausado.
- Libere o Node.js no Firewall do Windows em redes **públicas** também: *Painel de Controle › Firewall do Windows › Permitir um aplicativo*.
</details>

<details>
<summary><b>"Node.js não encontrado"</b></summary>

Instale o Node.js LTS em [nodejs.org](https://nodejs.org) e abra o `Iniciar-Tuco.bat` de novo.
</details>

<details>
<summary><b>O monitor da GPU fica vazio</b></summary>

O monitor usa o `nvidia-smi`, que vem com o driver da NVIDIA. Placas AMD e Intel ainda não são suportadas.
</details>

## Como funciona

```
 Celular Android                          PC com Windows
┌──────────────────┐   tethering USB    ┌───────────────────────────────┐
│ App Tuco Desk    │ ◄────────────────► │ Servidor Node.js (porta 8770) │
│ (WebView, tela   │  HTTP + SSE        │  ├─ volume: Core Audio (PS)   │
│  cheia, sempre   │  descoberta UDP    │  ├─ mídia: SMTC (PS)          │
│  acesa)          │  (porta 8771)      │  ├─ GPU: nvidia-smi           │
└──────────────────┘                    │  └─ ícone na bandeja (PS)     │
                                        └───────────────────────────────┘
```

- **`server/`**: servidor Node.js **sem dependências**. Só aceita conexões do próprio PC e de redes privadas, e cada celular precisa parear uma vez com o código de 4 dígitos (depois recebe um token).
- **`server/ps/`**: workers em PowerShell para o áudio do Windows (Core Audio, com alternativa `IChannelAudioVolume` para builds do Windows 11 que não expõem `ISimpleAudioVolume`), teclas de mídia e "tocando agora" (SMTC).
- **`public/`**: a interface que aparece no celular (HTML, CSS e JS puros).
- **`android/`**: app Android leve em Java (WebView) que descobre o PC, guarda o pareamento e mantém a tela ligada.
- **`tray/`**: ícone da bandeja do Windows que roda o servidor escondido.

## Para desenvolvedores

```bash
npm start   # fora do Windows roda em modo simulado: abra http://localhost:8770
npm test
```

O APK é compilado pelo GitHub Actions (`.github/workflows/apk.yml`) a cada push na `main` que mexe em `android/`, e publicado como release. A chave de assinatura não fica no repositório: o workflow lê os segredos `TUCO_KEYSTORE_B64` e `TUCO_KEY_PASSWORD`. Em forks, sem esses segredos, o APK sai assinado com a chave de debug.

Contribuições são bem-vindas: abra uma issue ou um pull request.

## Licença

[MIT](LICENSE) © Fantasma3d

---

<a id="english"></a>

## English

**Tuco Desk** turns a spare Android phone into a desk control panel for your Windows PC: master and per-app volume, media controls with album art, a live NVIDIA GPU monitor (usage, watts, temperature, VRAM) and a to-do list.

The phone talks to the PC over **USB tethering**, so it needs no Wi-Fi, no USB debugging and no ADB.

**Install:** install [Node.js LTS](https://nodejs.org) on the PC, download the **Source code (zip)** from the [latest release](https://github.com/Fantasma3d/tuco-desk/releases/latest), extract it and run `Iniciar-Tuco.bat` (a tray icon appears; allow Node.js on public networks in the firewall). On the phone, install the `TucoDesk-*.apk` from the same release, turn on USB tethering and open the app. It finds the PC by itself and asks for the 4-digit code shown when you double-click the tray icon.

The UI is in Portuguese. Licensed under [MIT](LICENSE).
