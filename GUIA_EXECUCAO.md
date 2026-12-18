# Execucao local

Este projeto mantém o player de demonstração e uma API local para os pipelines de acessibilidade.
O backend escuta somente em `127.0.0.1`.

## Estrutura do código

- `src/frontend/`: player e interface.
- `src/backend/`: API, serviços, modelos e gerenciamento dos plugins.
- `src/plugins/`: implementações locais de Whisper, audiodescrição com Ollama/Gemma, Piper TTS e Chatterbox.

## Requisitos

- Node.js 20.19+ ou 22.12+ e npm.
- Python 3.10–3.12 para Whisper, geração do roteiro AD e Piper TTS.
- FFmpeg disponível no `PATH`.
- Ollama e o modelo Gemma para gerar roteiros AD.

O player usa Piper para sintetizar o áudio AD. O pacote Piper deve ser instalado no ambiente Python
principal; o modelo `pt_BR-cadu-medium.onnx` fica na raiz e sua configuração JSON na pasta
`src/plugins/piper-tts`. O Chatterbox é uma alternativa opcional, instalada em um ambiente separado;
a instalação baixa dependências grandes e o modelo ocupa cerca de 3 GB no primeiro uso.

## Configuração

Na raiz do projeto:

```powershell
npm install
Copy-Item .env.example .env
npm run setup:python
.\.venv\Scripts\python.exe -m pip install piper-tts==1.9.2
```

Em Linux/macOS, use `./.venv/bin/python -m pip install piper-tts==1.9.2` para instalar o Piper no
mesmo ambiente. `npm run setup:python` não instala esse pacote. O modelo
(`pt_BR-cadu-medium.onnx`) e sua configuração (`src/plugins/piper-tts/pt_BR-cadu-medium.onnx.json`)
já estão incluídos; não é necessário baixá-los separadamente.

Edite `.env` se necessário. `PIPER_DEVICE` usa `cpu` por padrão; `cuda` só funciona com runtime
compatível. `PIPER_PYTHON` é uma opção para indicar outro executável Python.

> Se você já tinha um `.env` de uma versão anterior, confira `AIAD_LOCAL_MAX_FRAMES` (agora `1`) e
> `AIAD_WHISPER_MODEL` (agora `base`): valores antigos (`4` e `small`) continuam válidos, mas deixam
> a audiodescrição várias vezes mais lenta. Compare com o `.env.example`.

Ollama não precisa de
API key. No Windows, instale pelo comando oficial; para outros sistemas, use o instalador em
<https://ollama.com/download>:

```powershell
irm https://ollama.com/install.ps1 | iex
```

Abra o aplicativo Ollama para iniciar o servidor no Windows. Em Linux, se o serviço ainda não
estiver rodando, inicie-o em um terminal separado com `ollama serve`. Baixe o modelo configurado:

```powershell
ollama pull gemma3:4b
```

O Ollama deve responder em `http://127.0.0.1:11434`; os valores correspondentes estão em
`AIAD_LOCAL_BASE_URL` e `AIAD_LOCAL_MODEL` no `.env`. O Whisper usa `faster-whisper` (requisito
`faster-whisper>=1.0`) e baixa o modelo `small` na primeira transcrição. O setup também instala as
dependências `openai>=1.40` e `webvtt-py>=0.5.1` usadas pelo roteiro AD.

Para habilitar a alternativa de síntese local com Chatterbox, instale Python 3.11 ou 3.12 e rode:

```powershell
npm run setup:chatterbox
```

Esse comando cria `.venv-chatterbox` separado do ambiente Whisper/AD. O Chatterbox pode usar CUDA
quando encontra uma GPU NVIDIA compatível; sem isso, usa CPU e pode ser lento.

## Iniciar

```powershell
npm run dev:all
```

- Player de demonstração: <http://localhost:5173/tv3>
- API e plugins: <http://localhost:3001/api/health>

O endpoint de health lista os plugins disponíveis. As rotas administrativas da API usam a passphrase
configurada em `APP_PASSPHRASE`. O player nas rotas `/tv3` e `/conteudo/:contentId` consulta a API
para obter recursos de acessibilidade e solicitar geração de CC e AD. A geração automática de CWI
não está disponível.

### Antes de demonstrar

A geração depende de três coisas fora do Node. Vale conferir antes:

```powershell
ffmpeg -version                      # precisa estar no PATH
curl http://127.0.0.1:11434/api/tags  # Ollama no ar, com gemma3:4b na lista
curl http://127.0.0.1:3001/api/health # plugins carregados
```

Se `/api/health` não listar `whisper-asr`, `ai-audio-description` e `piper-tts`, a opção
correspondente aparece como indisponível no menu do player.

## Como funciona a geração progressiva

Quando o usuário pede um recurso que o conteúdo ainda não tem (pelo menu de acessibilidade ou pelos
atalhos `2` para CC e `4` para AD):

1. Um card pergunta se deve gerar.
2. Ao confirmar, **o vídeo pausa** e aparece só um indicador de carregamento redondo no canto
   superior direito, com a porcentagem.
3. Assim que a **primeira parte** do recurso fica pronta, o vídeo **volta ao início** já com o
   recurso ligado e o indicador some.
4. O restante continua sendo gerado em segundo plano e vai entrando na reprodução: novas legendas
   aparecem conforme o Whisper avança, e novas locuções entram conforme o Piper as sintetiza.

O que define "primeira parte":

- **CC**: `PLAYER_CC_SAFETY_MARGIN_SECONDS` segundos de legenda prontos (padrão 10). Durante a
  reprodução o vídeo só pausa se alcançar o trecho ainda não transcrito, e volta sozinho.
- **AD**: o primeiro bloco de narração sintetizado. O roteiro publica cada descrição assim que o
  modelo de visão a devolve, e a síntese roda em cima do que já chegou — por isso a audiodescrição
  começa em dezenas de segundos em vez de minutos. Um bloco que falha não derruba os demais.

Reprocessar: pedir de novo um recurso cujo roteiro ficou incompleto reaproveita as descrições já
escritas e só sintetiza o que faltou.

## Navegação por controle remoto

Toda a aplicação é navegável sem mouse:

| Tecla | Ação |
| --- | --- |
| `Tab` / `Shift+Tab` | Próximo/anterior na ordem da página |
| Setas | Movem o foco para o elemento mais próximo naquela direção |
| `Enter` / `Espaço` | Aciona o item focado |
| `1` | Voltar |
| `2` / `3` / `4` | CC / CWI / AD |
| `5` | Abre o card de avaliação |

No player, com o foco "solto" (fora de qualquer botão), as setas controlam o vídeo: `←`/`→` avançam
e retrocedem 10 s, `↑`/`↓` mudam o volume e `Enter` alterna play/pause.

## Persistência dos recursos gerados

Ao iniciar, o backend registra os conteúdos do catálogo com vídeo em `storage/`, incluindo os assets
estáticos de CC/CWI declarados no catálogo. Essa inicialização é idempotente. Roteiros, legendas e
áudios gerados também são gravados em `storage/` e permanecem disponíveis após reiniciar o backend
na mesma máquina.

`storage/` não é versionada. Um clone novo recria os projetos e assets-base, mas não recebe os
resultados que foram gerados em outra máquina. Para compartilhar gerações entre máquinas, use uma
instância comum do backend com armazenamento persistente; cada clone com seu próprio backend mantém
seus resultados localmente.

## Testes

Os testes em `node:test` rodam direto:

```powershell
node --import tsx --test src/backend/jobs/*.test.ts src/backend/services/*.test.ts src/frontend/utils/*.test.js
```

Parte da suíte (`assParser`, `synthesisScript`, `taskManager`, `PluginManager`, `taskController`,
`nonSpeechCues`, `testStorageIsolation`) foi escrita para o Vitest, que não está nas dependências do
projeto; esses arquivos só rodam depois de instalar o Vitest.

Lint: `npm run lint`.

## Ajustes de velocidade da audiodescrição

O gargalo é o modelo de visão rodando em CPU. Os limites padrão priorizam velocidade:

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `AIAD_LOCAL_MAX_FRAMES` | `1` | Quadros por pausa enviados ao modelo |
| `AIAD_MAX_SEGMENTS` | `10` | Quantas pausas (as maiores) são descritas |
| `AIAD_MAX_OUTPUT_TOKENS` | `80` | Tamanho máximo de cada narração |
| `AIAD_WHISPER_MODEL` | `base` | Modelo usado só para localizar as falas |

Com GPU disponível, subir `AIAD_LOCAL_MAX_FRAMES` para 3–4 e `AIAD_MAX_SEGMENTS` para 20 melhora a
qualidade das descrições. A detecção de cortes de cena (que decodificava o vídeo inteiro) está
desligada; as descrições são geradas em sequência, porque cada uma é escrita considerando as
anteriores.

## Pastas locais

`storage/`, `uploads/`, `outputs/`, `.venv/` e `.venv-chatterbox/` são gerados localmente e não devem
ser commitados.
