# `zinc`: linha de comando para agentes de IA

O `zinc.exe` deixa scripts e agentes de IA (Claude Code, Codex, Cursor e afins) gravarem a tela
com o Zinc Studio, sem clicar em nada: gravar, parar, listar projetos e exportar o vídeo final
com zoom automático, cursor suavizado e fundo, exatamente como o editor faz.

## Como funciona

- O Zinc Studio abre um canal local (TCP em `127.0.0.1`, porta aleatória) e escreve
  `%APPDATA%\Zinc Studio\control.json` com a porta e um token. Só quem lê esse arquivo consegue
  mandar comandos.
- O `zinc` lê esse arquivo e conversa com o app. Se o app não estiver rodando, ele o abre na
  bandeja (`zinc-studio.exe --background`), sem barra de ferramentas nem janela.
- Toda saída em **stdout é um único JSON**: `{"ok": true, ...}` ou `{"ok": false, "error": "..."}`.
  O código de saída é 0 em sucesso e 1 em erro. Progresso (exportação, abertura do app) vai para stderr.
- Gravações feitas pela CLI não abrem o mini player nem o editor depois (use `--show-ui` para isso).
  A barra flutuante de gravação segue a configuração do app e nunca aparece no vídeo.

## Onde fica

| Situação | Caminho |
|---|---|
| Instalado | `zinc.exe` na pasta de instalação do Zinc Studio (ao lado do `zinc-studio.exe`) |
| Desenvolvimento | `cli\target\release\zinc.exe` (gere com `npm run build:cli`) |

Coloque a pasta no `PATH` para chamar só `zinc`. Se o `zinc.exe` não achar o app sozinho,
defina `ZINC_STUDIO_EXE` com o caminho do `zinc-studio.exe`.

## Comandos

```text
zinc status                         estado do app (rodando, gravando, pastas)
zinc sources                        monitores e janelas que podem ser gravados
zinc record start [ALVO] [OPÇÕES]   começa a gravar e volta na hora
zinc record stop                    para, salva e mostra o projeto criado
zinc record pause | resume          pausa/retoma (trechos pausados já saem cortados)
zinc record cancel                  descarta a gravação em andamento
zinc record [ALVO] [OPÇÕES] --duration SEG
                                    grava SEG segundos, para e mostra o projeto
zinc projects [--limit N]           projetos, do mais novo ao mais antigo
zinc project [ID|last] [--full]     detalhes de um projeto (--full: project.json inteiro)
zinc export [ID|last] [OPÇÕES]      exporta com zoom automático, cursor e fundo
zinc open [ID|last]                 abre o projeto no editor
zinc show | launch | quit           mostra a janela, só inicia o app, encerra o app
```

**Alvo** (padrão: monitor principal inteiro)

| Opção | O que grava |
|---|---|
| `--display ID` | um monitor: `DISPLAY1`, `1` ou `primary` (veja `zinc sources`) |
| `--window TEXTO` | uma janela, pelo HWND ou por parte do título (sem diferenciar maiúsculas) |
| `--area X,Y,L,A` | um retângulo em pixels físicos, a partir do canto do monitor |

**Gravação:** `--mic [ID]` (sem ID, o microfone padrão), `--system-audio`, `--countdown N` (0 a 10, padrão 0),
`--highlight-area`, `--show-ui`.

**Exportação:** `--out CAMINHO` (padrão: pasta de vídeos com o nome do projeto, sem sobrescrever),
`--format mp4|hevc|gif`, `--height 720|1080|1440|2160`, `--fps 24|30|60`, `--quality studio|social|web`, `--no-loop`.

## Receitas para agentes

Gravar uma demonstração enquanto o agente opera um app (o agente faz as ações entre o start e o stop):

```powershell
zinc record start --window "Chrome"
# ... o agente clica, digita, navega ...
zinc record stop                   # devolve o projeto: id, pasta, vídeo bruto, cliques
zinc export last --out C:\Videos\demo.mp4 --fps 30
```

Gravar um trecho com duração fixa e gerar um GIF:

```powershell
zinc record --area 0,0,1280,720 --duration 10
zinc export last --format gif --height 720
```

Exemplo de resposta de `zinc record stop`:

```json
{
  "ok": true,
  "project": {
    "id": "3f6c…",
    "name": "Gravação 04/12/2026 16:40",
    "duration": 12.4,
    "dir": "C:\\Users\\voce\\AppData\\Roaming\\Zinc Studio\\projects\\3f6c…",
    "video": "C:\\Users\\voce\\AppData\\Roaming\\Zinc Studio\\projects\\3f6c…\\video.mp4",
    "clicks": 7,
    "keys": 12,
    "pauses": 0,
    "edited": false,
    "webcam": false
  }
}
```

## Bom saber

- O `video` de um projeto é a gravação bruta (sem cursor, sem zoom). O vídeo pronto para postar sai do `zinc export`.
- Projetos novos já ganham zoom automático nos cliques; o que estiver editado no editor também vale na exportação.
- A exportação roda no editor, escondido, e leva mais ou menos o tempo do vídeo. Uma de cada vez.
- Só uma gravação por vez; `zinc status` mostra se há uma em andamento.
