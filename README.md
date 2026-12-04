# Tuco Desk

Transforma um celular Android (ligado no PC pelo cabo, com **tethering USB**) em painel de mesa: volume geral e por app, controle de mídia, "tocando agora", to-do list e monitor da GPU.

## Como funciona
- **PC** (`server/`): servidor Node.js sem dependências na porta 8770. Só aceita o próprio PC e redes privadas; o celular precisa parear uma vez com um código de 4 dígitos.
- **Descoberta**: o PC anuncia onde está por UDP (porta 8771) na rede do tethering. O app também testa o último endereço e, se precisar, varre a rede do cabo.
- **Celular** (`android/`): APK leve (WebView em tela cheia, tela sempre ligada) que acha o PC sozinho e guarda o pareamento. Compilado pelo GitHub Actions (`.github/workflows/apk.yml`).
- Volume: Windows Core Audio via PowerShell (`server/ps/audio-worker.ps1`). Em builds do Windows 11 que não expõem `ISimpleAudioVolume`, usa `IChannelAudioVolume`.
- Tocando agora: controles de mídia do Windows (SMTC) via PowerShell (`server/ps/media-worker.ps1`).

## Rodar no PC
- Node.js 20+. Duplo clique em `Iniciar-Tuco.bat`: o Tuco abre escondido, com um ícone na bandeja (perto do relógio).
- Botão direito no ícone: código de pareamento, pausar/retomar, iniciar com o Windows, desparear celulares, log e sair. Clique duplo mostra o código.
- Na primeira vez ele já se coloca para iniciar com o Windows (atalho na pasta Inicializar; dá para desligar pelo menu).
- Log: `%LOCALAPPDATA%\TucoDesk\servidor.log`.
- Na primeira vez o Firewall do Windows pergunta: permita em **redes privadas e públicas** (a rede do tethering costuma ser marcada como pública).
- Fora do Windows roda em modo simulado: `npm start` e abra http://localhost:8770.
- Testes: `npm test`.
