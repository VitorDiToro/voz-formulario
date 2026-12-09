# Formulário por voz (POC)

Página web, pensada para o celular, em que cada campo do formulário tem um botão 🎤.
A pessoa toca, fala e toca de novo. O áudio vai para um servidor Python, que transcreve
via [Groq](https://console.groq.com) (modelo Whisper `whisper-large-v3-turbo`, em português),
e o texto é **adicionado ao final** do campo, onde pode ser editado.

Design e plano: `docs/2026-12-09-transcricao-por-voz-design.md` e `docs/2026-12-09-transcricao-por-voz-plan.md`.

```
celular (navegador)  ──áudio──▶  FastAPI /api/transcribe  ──▶  Groq (Whisper)
       ◀────────────── texto ──────────────┘
```

## Pré-requisitos

- Python 3.14 (o do sistema; usa `venv` + `pip`)
- Node 22 (só para rodar os testes do frontend)
- Uma chave gratuita do Groq: console.groq.com → **API Keys** → *Create API Key*

## Configurar e instalar

```bash
cp .env.example .env          # depois cole a chave em GROQ_API_KEY
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
```

Variáveis do `.env`:

| Variável | Para quê |
|---|---|
| `GROQ_API_KEY` | obrigatória |
| `GROQ_MODEL` | padrão `whisper-large-v3-turbo` |
| `WHISPER_PROMPT` | opcional: termos do domínio que o modelo deve acertar (ex.: `CNPJ, boleto, nota fiscal`) |

## Rodar

```bash
.venv/bin/uvicorn app.main:create_app --factory --env-file .env --port 8000
```

No computador, abra `http://localhost:8000`. Em `localhost` o navegador libera o microfone sem HTTPS.

## Testes

```bash
.venv/bin/pytest -q && npm test
```

## Acessar pelo celular (HTTPS via túnel)

O navegador do celular só libera o microfone em HTTPS. Um túnel temporário do Cloudflare
resolve isso sem precisar de conta:

```bash
mkdir -p ~/.local/bin
curl -L -o ~/.local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
chmod +x ~/.local/bin/cloudflared
~/.local/bin/cloudflared tunnel --url http://localhost:8000
```

Abra no celular a URL `https://<algo>.trycloudflare.com` que aparece no terminal.

> ⚠️ Enquanto o túnel estiver aberto, **qualquer pessoa com a URL** pode usar a página e
> consumir sua cota do Groq. Feche o túnel (Ctrl+C) quando terminar de testar.

## Como funciona

- `app/static/`: página (HTML/CSS/JS puro, sem build). Grava com `MediaRecorder`
  (webm/opus no Android e Chrome, mp4/aac no iPhone) e envia o áudio inteiro ao parar.
  Mostra a duração do áudio, a espera total percebida e o tempo gasto no Groq.
- `app/main.py`: `POST /api/transcribe` valida o áudio (formato, vazio, limite de 25 MB)
  e devolve `{text, provider_ms, server_ms}`. Áudio e texto não são gravados nem logados.
- `app/transcriber.py`: interface `Transcriber` comum a qualquer fornecedor.
- `app/groq_transcriber.py`: implementação para o Groq.

### Trocar de fornecedor

Crie uma classe com `async def transcribe(audio, filename, mime, language) -> TranscriptionResult`
(ver `app/transcriber.py`) e devolva-a em `transcriber_from_env()` (`app/main.py`).
Ex.: AssemblyAI, OpenAI ou `faster-whisper` local.

## Limitações conhecidas

- **Camada gratuita do Groq** tem limites por minuto e por dia; ao estourar, a página avisa
  "Limite gratuito do Groq atingido…".
- **Silêncio:** o Whisper às vezes "inventa" frases como "Legendas pela comunidade Amara.org".
  Uma lista fixa (`clean_transcript`) descarta as mais comuns quando são a resposta inteira.
- **O texto só aparece depois que a pessoa para de falar.** Se a espera incomodar em comentários
  longos, a evolução prevista é enviar frase a frase (detectando pausas no navegador), usando a mesma API.
- Gravação limitada a 5 minutos por vez.

## Resultados do POC

_A preencher após o teste no celular: aparelho/navegador, duração do áudio, espera total,
tempo no Groq e impressão de precisão._
