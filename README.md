<p align="center">
  <img src="build/icon.png" width="128" height="128" alt="Ícone do Zinc Studio">
</p>

<h1 align="center">Zinc Studio</h1>

<p align="center">
  <b>Gravação de tela com zoom automático; uma reimplementação open source inspirada no Screen Studio, feita para Windows.</b><br>
  Grave a tela, uma janela ou uma área, e o editor cuida do resto: zoom que segue o mouse,<br>
  cursor suavizado, fundos bonitos e exportação em MP4 ou GIF. Offline, sem conta e sem marca d'água.
</p>

<p align="center">
  <img alt="Rust + Tauri 2" src="https://img.shields.io/badge/Rust%20%C2%B7%20Tauri%202-b7410e?style=flat-square&logo=rust&logoColor=white">
  <img alt="React + TypeScript" src="https://img.shields.io/badge/React%20%C2%B7%20TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Windows 10 · 11" src="https://img.shields.io/badge/Windows%2010%20%C2%B7%2011-nativo-2f7bf5?style=flat-square&logo=windows">
  <img alt="Licença: MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-3a3a3a?style=flat-square">
  <img alt="Status: alfa" src="https://img.shields.io/badge/status-alfa-d69e2e?style=flat-square">
  <img alt="Feito com IA" src="https://img.shields.io/badge/feito%20com-Claude%20Code-d97757?style=flat-square&logo=anthropic&logoColor=white">
</p>

<p align="center">
  <a href="#recursos">Recursos</a> ·
  <a href="#tudo-o-que-vem-na-caixa">Na caixa</a> ·
  <a href="#atalhos">Atalhos</a> ·
  <a href="#por-baixo-do-capô">Por baixo do capô</a> ·
  <a href="#linha-de-comando-para-ias">Linha de comando</a> ·
  <a href="#comece-agora">Comece agora</a> ·
  <a href="#downloads">Downloads</a> ·
  <a href="#feito-com-ia">Feito com IA</a>
</p>

<br>

> [!NOTE]
> **O Zinc Studio nasceu como um experimento:** recriar, com a ajuda de IA, a experiência de um gravador
> de tela "premium" do macOS no Windows. Todo o código foi escrito do zero, em pares com o
> [Claude Code](https://claude.com/claude-code).

> [!TIP]
> **Novidade na 0.4.0: o Zinc Studio agora é em Rust.** A parte nativa, que era Electron, foi reescrita em
> Rust com [Tauri 2](https://tauri.app/) e usa o WebView2 do Windows em vez de levar um Chromium junto. O instalador
> caiu de 228 MB (0.3.10) para 121 MB, e os projetos e configurações ficam na mesma pasta de antes.

<br>

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>🎯 Zoom automático</h3>
      Cada clique vira um zoom suave que acompanha o mouse. Cliques em sequência se juntam em uma única tomada estável.
    </td>
    <td width="25%" valign="top">
      <h3>🖱️ Cursor de cinema</h3>
      O cursor do sistema fica fora do vídeo e o editor desenha o seu próprio, suavizado por molas, no tamanho que você quiser.
    </td>
    <td width="25%" valign="top">
      <h3>🎨 Pronto para postar</h3>
      Fundos em gradiente ou imagem própria, margem, cantos arredondados, sombra e proporções 16:9, 4:3, 1:1 e 9:16.
    </td>
    <td width="25%" valign="top">
      <h3>⚡ Leve na gravação</h3>
      Captura nativa pelo Windows Graphics Capture com encoder de hardware (NVENC, AMF ou Quick Sync) quando disponível.
    </td>
  </tr>
</table>

<br>

## Recursos

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Grave o que importa</h3>
      Uma barra flutuante escolhe o que gravar: <b>a tela inteira</b>, <b>uma janela</b> (com miniaturas de todas as janelas abertas) ou <b>uma área</b> desenhada com o mouse. Escolha o microfone, a webcam, ligue ou desligue o áudio do sistema e defina uma contagem regressiva de 3, 5 ou 10 segundos.
      <br><br>
      Durante a gravação, dá para <b>pausar</b>, <b>recomeçar</b> do zero ou abrir as <b>notas do apresentador</b>, um teleprompter com rolagem automática. O Zinc Studio registra a posição do mouse, cada clique e os atalhos de teclado, para que o editor saiba exatamente onde a ação aconteceu. Também dá para importar um vídeo que já existe e editá-lo do mesmo jeito.
    </td>
    <td width="50%" valign="top">
      <h3>Zoom que entende o seu vídeo</h3>
      Os zooms são criados sozinhos a partir dos cliques e aparecem na timeline, onde você pode mover, esticar, apagar ou criar novos. Cada zoom tem intensidade própria (1,1× a 3,5×), pode <b>seguir o mouse</b> ou ficar <b>travado em um ponto fixo</b>, e pode ser uma <b>lupa</b> redonda que amplia só o ponto de interesse. Dá ainda para <b>inclinar</b> a tela em perspectiva e tocar um som a cada zoom.
      <br><br>
      A câmera usa três perfis de movimento (<i>suave</i>, <i>ágil</i> e <i>lento</i>), com desfoque de movimento opcional. Como a gravação já está completa, ela antecipa o movimento do cursor em vez de correr atrás dele.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Corte sem medo</h3>
      Divida o vídeo em trechos com <kbd>S</kbd>, apague o que não serve e a reprodução pula os cortes automaticamente. Cada trecho tem <b>velocidade</b> própria (0,25× a 8×) e volume próprio, e os momentos pausados já chegam cortados. Desfazer e refazer funcionam para tudo, até depois de arrastar um controle deslizante.
      <br><br>
      Uma timeline com zoom próprio (<kbd>Ctrl</kbd> + roda do mouse) deixa ajustar cortes, zooms e máscaras com precisão de quadro.
    </td>
    <td width="50%" valign="top">
      <h3>Cliques que se veem</h3>
      Uma onda ou círculo marca cada clique, com som de clique opcional, e um leve <b>pulso de zoom</b> dá peso à ação. O cursor desenhado vem em vários conjuntos (macOS, toque, Halloween e mais), tem quatro opções de animação, pode ser aumentado até 3×, inclinar ao se mover, remover tremidas e sumir quando fica parado. Os atalhos de teclado usados podem aparecer na tela.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Esconda e destaque</h3>
      <b>Máscaras</b> na timeline (<kbd>M</kbd>) desfocam e-mails, senhas e nomes, ou escurecem o resto da tela para destacar uma área.
      <br><br>
      A <b>webcam</b> gravada junto aparece num canto, em círculo, cantos arredondados ou quadrado, e pode diminuir durante os zooms.
    </td>
    <td width="50%" valign="top">
      <h3>Som limpo</h3>
      Volume geral, <b>redução de ruído</b> e nivelamento da voz, além de <b>música de fundo</b> com entrada e saída suaves.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Modo tutorial</h3>
      Cada clique pode virar um <b>passo</b>: um contorno se desenha em volta do ponto, o resto da tela escurece e uma <b>legenda</b> explica a ação, com som opcional.
    </td>
    <td width="50%" valign="top">
      <h3>Feito para agentes de IA</h3>
      O <code>zinc.exe</code> grava, lista projetos e exporta pelo terminal, com respostas em JSON. Veja a <a href="#linha-de-comando-para-ias">linha de comando</a>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Um visual que vende o vídeo</h3>
      Catorze fundos prontos, <b>182 wallpapers</b> em nove coleções (Energy, Glassmorphism, Iridescent, macOS, Midnight, Radiant, Raycast, Spring e Sunset), gradientes e cores próprios, a <b>seda animada</b> (um fundo em movimento) ou uma imagem sua com desfoque. Ajuste margem, cantos, borda interna, sombra e correção de cor, e escolha a proporção certa para YouTube, Instagram, Reels ou TikTok. Salve o visual em <b>predefinições</b> para reaproveitar nos próximos projetos.
    </td>
    <td width="50%" valign="top">
      <h3>Exporte para qualquer lugar</h3>
      <b>MP4</b> (H.264 ou HEVC) ou <b>GIF</b>, em 720p, 1080p, 1440p ou 4K, a 24, 30 ou 60 fps, ou só o quadro atual como imagem. O que você vê na prévia é exatamente o que sai no arquivo: o mesmo motor desenha a prévia e a exportação.
    </td>
  </tr>
</table>

<br>

## Tudo o que vem na caixa

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🎬 Captura</h4>
      Tela · Janela · Área · Microfone · Áudio do sistema · Webcam · Contagem regressiva · Pausar e recomeçar · Notas do apresentador · Rastreio de mouse, cliques e teclas · Importar vídeo · Ícone na bandeja do sistema · Vários monitores · Encoders NVENC, AMF, Quick Sync e libx264
    </td>
    <td width="33%" valign="top">
      <h4>✂️ Edição</h4>
      Zooms automáticos e manuais · Zoom seguindo o mouse, fixo ou lupa · Cortes, trechos e velocidade · Máscaras de desfoque e destaque · Desfazer/refazer · Timeline com zoom · Cursor suavizado · Onda, som e pulso no clique · Atalhos na tela · Redução de ruído e música · Modo tutorial · Paleta de comandos
    </td>
    <td width="33%" valign="top">
      <h4>📦 Saída</h4>
      MP4 (H.264 ou HEVC), GIF e quadro avulso · 720p a 4K · 24, 30 e 60 fps · 182 wallpapers em 9 coleções, fundos, gradientes e imagem própria · Margem, cantos, borda e sombra · Correção de cor · Proporções original, 16:9, 4:3, 1:1, 4:5, 3:4, 9:16 e livre · Predefinições · Biblioteca de projetos com busca e miniaturas · Exportação pela linha de comando
    </td>
  </tr>
</table>

<br>

## Atalhos

| Atalho | Ação |
|---|---|
| <kbd>Espaço</kbd> | Reproduzir / pausar |
| <kbd>←</kbd> <kbd>→</kbd> | Avançar ou voltar (<kbd>Shift</kbd> para pulos maiores) |
| <kbd>,</kbd> <kbd>.</kbd> | Voltar ou avançar um quadro |
| <kbd>Home</kbd> / <kbd>End</kbd> | Ir para o início / fim |
| <kbd>L</kbd> | Repetir em loop |
| <kbd>S</kbd> | Dividir o trecho na posição atual |
| <kbd>Z</kbd> | Adicionar um zoom na posição atual |
| <kbd>M</kbd> | Adicionar uma máscara na posição atual |
| <kbd>Delete</kbd> | Apagar o zoom, trecho ou máscara selecionado |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | Desfazer / refazer |
| <kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>Ctrl</kbd> + <kbd>-</kbd> | Zoom da timeline |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Paleta de comandos |
| <kbd>Ctrl</kbd> + <kbd>E</kbd> | Exportar |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Copiar o quadro atual |
| <kbd>Esc</kbd> | Fechar menus ou a barra de gravação |

## Por baixo do capô

- **Rust + Tauri 2:** janelas, bandeja, atalhos globais, captura, projetos e ffmpeg ficam em Rust; a interface em React roda no WebView2 do Windows.
- **Captura nativa:** a tela é gravada pelo `gfxcapture` (Windows Graphics Capture) do ffmpeg 8+, que deixa o cursor do sistema fora do vídeo mesmo com ponteiros grandes ou personalizados; o `ddagrab` (Desktop Duplication) fica como reserva. O ffmpeg vem junto com o app, e o encoder de hardware é detectado na inicialização, com `libx264` como reserva.
- **Mouse e teclado:** hooks de baixo nível do Windows (`WH_MOUSE_LL` e `WH_KEYBOARD_LL`), chamados direto do Rust, registram movimentos, cliques e teclas em sincronia com o início do vídeo.
- **Áudio do sistema:** gravado por WASAPI loopback com o [`cpal`](https://github.com/RustAudio/cpal).
- **Mídia sob demanda:** o protocolo interno `zinc-media` entrega ao editor só os pedaços do vídeo que estão sendo tocados, sem carregar o arquivo inteiro na memória.
- **Motor de movimento:** câmera e cursor são guiados por molas amortecidas (massa, rigidez e amortecimento), simuladas uma vez sobre toda a timeline a 240 Hz. Por ser determinística, a simulação mostra o mesmo movimento ao arrastar, na prévia e na exportação.
- **Um só renderizador:** a mesma função `drawFrame` desenha cada quadro no canvas da prévia e no canvas da exportação.
- **Wallpapers:** as 182 imagens ficam em `assets/wallpapers` (e vão junto no instalador) e as miniaturas da galeria em `assets/wallpapers/.thumbs`. O projeto guarda só a referência (`library:Coleção/arquivo.jpg`) e a imagem é recarregada ao abrir, então o `project.json` continua com poucos kilobytes.
- **Exportação:** os trechos mantidos são renderizados em tempo real, gravados com `MediaRecorder` junto com o áudio original e convertidos pelo ffmpeg em MP4 ou GIF.
- **Projetos locais:** cada gravação vira uma pasta em `%APPDATA%\Zinc Studio\projects`, com o vídeo, os dados do mouse e as suas edições. Nada sai do seu computador.

```
src-tauri/       parte nativa em Rust (Tauri 2)
└── src/
    ├── lib.rs         janelas, bandeja, atalhos, projetos e exportação
    ├── capture.rs     captura de tela pelo ffmpeg e escolha do encoder
    ├── tracking.rs    mouse, cliques e teclas
    ├── loopback.rs    áudio do sistema
    ├── media.rs       vídeo e áudio servidos ao editor, formas de onda
    ├── control.rs     canal local usado pela linha de comando
    └── win.rs         monitores, janelas e miniaturas (Win32)
cli/             o zinc.exe, a linha de comando, também em Rust
src/renderer/    interface em React: barra de gravação, editor, timeline, motor de movimento e exportação
```

## Linha de comando (para IAs)

O `zinc.exe` deixa agentes de IA e scripts gravarem e exportarem sem tocar na interface.
Toda resposta é um JSON em stdout, e o app abre sozinho na bandeja quando preciso.

```powershell
zinc record start --window "Chrome" --mic   # começa a gravar e volta na hora
zinc record stop                             # salva e devolve o projeto
zinc export last --out C:\Videos\demo.mp4    # vídeo final com zoom, cursor e fundo
```

Todos os comandos e receitas estão em [docs/cli.md](docs/cli.md); `zinc help` mostra o resumo.

## Comece agora

Você vai precisar, no Windows 10 ou 11, de:

- [Node.js](https://nodejs.org/) 22 ou mais recente;
- [Rust](https://rustup.rs/) estável, com as [Ferramentas de Build do Visual C++](https://visualstudio.microsoft.com/visual-cpp-build-tools/);
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/), que já vem no Windows 11.

```sh
git clone https://github.com/adriano-abreu/zinc-studio
cd zinc-studio
npm install
npm run fetch:ffmpeg   # baixa o ffmpeg para vendor/
npm run build:cli      # compila o zinc.exe
npm start              # compila e abre o app
```

O ffmpeg e o `zinc.exe` entram como recursos do app, por isso precisam existir antes do primeiro `npm start`.
A primeira compilação do Rust demora alguns minutos; as seguintes são rápidas.

Outros comandos:

```sh
npm run typecheck                                  # checa os tipos do TypeScript
cargo test --manifest-path src-tauri/Cargo.toml    # testes da parte em Rust
npm run dist                                       # gera o instalador em src-tauri/target/release/bundle/nsis/
```

> [!IMPORTANT]
> **Status:** o Zinc Studio está em alfa. Ele funciona para gravar, editar e exportar no dia a dia,
> mas espere arestas: a exportação leva o mesmo tempo que o vídeo, e por enquanto só o Windows é suportado.
> Encontrou um problema? [Abra uma issue](https://github.com/adriano-abreu/zinc-studio/issues) com a versão do Windows,
> a placa de vídeo e, se possível, um print.

## Downloads

Os instaladores ficam anexados a cada [release no GitHub](https://github.com/adriano-abreu/zinc-studio/releases).

| Sistema | Arquivo | Observações |
|---|---|---|
| Windows x64 | `Zinc Studio_<versão>_x64-setup.exe` | Instalador NSIS, só para o usuário atual (não pede administrador); inclui o `zinc.exe` |

O instalador ainda não é assinado, então o Windows SmartScreen pode pedir confirmação na primeira vez ("Mais informações" › "Executar assim mesmo").

## Feito com IA

O Zinc Studio é um projeto feito em pares com IA: a arquitetura, o motor de movimento, a captura nativa e a interface
foram escritos conversando com o [Claude Code](https://claude.com/claude-code), a partir da ideia de trazer para o
Windows o fluxo de trabalho do [Screen Studio](https://screen.studio/). É uma prova do que dá para construir hoje com
uma boa ideia, curiosidade e um assistente de código.

Inspiração de formato para este README: [PhotoCraft](https://github.com/storytold/photocraft).

---

## Licença e créditos

O Zinc Studio é distribuído sob a licença [MIT](LICENSE).
Copyright (c) 2026 Adriano Abreu.

Usa [Tauri](https://tauri.app/), [React](https://react.dev/), [Vite](https://vite.dev/),
[FFmpeg](https://ffmpeg.org/) (builds de [gyan.dev](https://www.gyan.dev/ffmpeg/builds/)), [windows-rs](https://github.com/microsoft/windows-rs)
e [cpal](https://github.com/RustAudio/cpal), cada um sob a sua própria licença. O FFmpeg é distribuído sob a GPL/LGPL.

A licença MIT cobre o código. Os wallpapers e os conjuntos de cursores vêm do Screen Studio e pertencem aos seus respectivos donos.

<sub>Screen Studio é uma marca de seus respectivos donos. O Zinc Studio é um projeto independente e open source, sem afiliação, patrocínio ou endosso do Screen Studio; o nome é usado apenas para descrever o fluxo de trabalho que serviu de inspiração.</sub>

<p align="center">
  <sub>Feito por <a href="https://github.com/adriano-abreu">Adriano Abreu</a> com o <a href="https://claude.com/claude-code">Claude Code</a>.</sub>
</p>

## Histórico de estrelas

[![Star History Chart](https://api.star-history.com/svg?repos=adriano-abreu/zinc-studio&type=Date)](https://www.star-history.com/#adriano-abreu/zinc-studio&Date)
