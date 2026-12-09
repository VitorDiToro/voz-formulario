# Preenchimento de formulário por voz — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página web (aberta no celular) com campos de formulário onde cada campo tem um botão 🎤; a fala é gravada, enviada a um servidor Python que transcreve via Groq, e o texto é anexado ao campo.

**Architecture:** O navegador grava com `MediaRecorder` e envia o áudio inteiro (multipart) para `POST /api/transcribe` num app FastAPI. O app chama um `Transcriber` (interface) cuja única implementação é `GroqTranscriber`, que fala HTTP direto com a API compatível com OpenAI do Groq. O próprio FastAPI serve os arquivos estáticos da página.

**Tech Stack:** Python 3.14 (venv + pip), FastAPI, uvicorn, python-multipart, httpx, python-dotenv, pytest; HTML/CSS/JS puro (ES modules, sem build); testes JS com `node --test` (Node 22).

**Spec:** `docs/2026-12-09-transcricao-por-voz-design.md`

## Global Constraints

- Raiz do projeto: `/home/vitorditoro/Git/pocs/voz-formulario/` (todos os caminhos abaixo são relativos a ela).
- Modelo: `whisper-large-v3-turbo`; idioma: `pt`; endpoint: `https://api.groq.com/openai/v1/audio/transcriptions`.
- `GROQ_API_KEY` só em `.env` (no `.gitignore`); nunca aparece em resposta HTTP nem em arquivo estático.
- Áudio e texto nunca são gravados em disco nem logados (só métricas: tamanho, mime, ms).
- Limite de gravação: 5 min (300 000 ms) no navegador; limite de upload: 25 MiB (26 214 400 bytes) no servidor.
- Gravações com menos de 1 000 ms não são enviadas.
- Texto transcrito é **anexado** ao fim do conteúdo atual do campo, nunca substitui.
- Todas as mensagens para o usuário em pt-BR.
- Commits terminam com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Silêncio ou ruído gravado** → Whisper em pt costuma "alucinar" frases como "Legendas pela comunidade Amara.org" ou "Obrigado por assistir"; esperado: nada é inserido e a página diz "Nenhuma fala detectada." (Task 1: `clean_transcript`; Task 2: teste de API.)
2. **Toque acidental (gravação < 1 s)** → não envia; mostra "Gravação muito curta." (Task 3: `isTooShort`.)
3. **Pessoa edita o campo enquanto a transcrição está em andamento** → o texto chega e é anexado ao valor *atual* do campo, preservando a edição. (Task 3: `appendTranscript`; Task 4 lê o valor no momento da chegada.)
4. **Celular bloqueia / troca de app no meio da gravação** → o gravador para, o que foi capturado é enviado normalmente, o botão volta ao estado parado e o microfone é liberado. (Task 4: verificação manual.)
5. **Limite gratuito do Groq (429) ou rede caída** → mensagem clara em pt-BR, botão volta ao normal, conteúdo do campo intacto. (Task 2: testes 429/502; Task 4: tratamento de `fetch` com falha.)

---

### Task 1: Esqueleto do projeto + interface `Transcriber` + `GroqTranscriber`

**Files:**
- Create: `.gitignore`, `.env.example`, `requirements.txt`, `requirements-dev.txt`, `package.json`
- Create: `app/__init__.py` (vazio), `app/transcriber.py`, `app/groq_transcriber.py`
- Test: `tests/__init__.py` (vazio), `tests/test_groq_transcriber.py`, `tests/test_transcriber.py`

**Interfaces:**
- Produces (`app/transcriber.py`):
  - `@dataclass(frozen=True) class TranscriptionResult: text: str`
  - `class TranscriptionError(Exception)`
  - `class ProviderRateLimited(TranscriptionError)`
  - `class Transcriber(Protocol): async def transcribe(self, audio: bytes, filename: str, mime: str, language: str) -> TranscriptionResult`
  - `def clean_transcript(text: str) -> str`
- Produces (`app/groq_transcriber.py`):
  - `class GroqTranscriber` com `__init__(self, api_key: str, model: str = "whisper-large-v3-turbo", base_url: str = "https://api.groq.com/openai/v1", http: httpx.AsyncClient | None = None, prompt: str | None = None)` e `async def transcribe(...)` conforme o Protocol.

- [ ] **Step 1: Criar estrutura, git e venv**

```bash
cd /home/vitorditoro/Git/pocs/voz-formulario
git init
python3 -m venv .venv
```
`.gitignore`: `.venv/`, `.env`, `__pycache__/`, `.pytest_cache/`, `node_modules/`.
`.env.example`: `GROQ_API_KEY=` / `GROQ_MODEL=whisper-large-v3-turbo` / `WHISPER_PROMPT=`.
`requirements.txt`: `fastapi`, `uvicorn`, `python-multipart`, `httpx`, `python-dotenv` (sem `uvicorn[standard]`, para evitar extensões nativas).
`requirements-dev.txt`: `-r requirements.txt` e `pytest`.
`package.json`: `{"name": "voz-formulario", "private": true, "type": "module", "scripts": {"test": "node --test tests/"}}`.

Run: `.venv/bin/pip install -r requirements-dev.txt`
Expected: instala sem erro de compilação. Se algum pacote falhar no 3.14, parar e reportar (não trocar de Python por conta própria).

- [ ] **Step 2: Escrever testes que falham**

`tests/test_transcriber.py`:
```python
from app.transcriber import clean_transcript

def test_clean_transcript_strips_whitespace():
    assert clean_transcript("  olá mundo \n") == "olá mundo"

def test_clean_transcript_drops_known_hallucinations_case_insensitive():
    for t in ["Legendas pela comunidade Amara.org", "obrigado por assistir.",
              "Obrigado.", "Tchau!", "...", ""]:
        assert clean_transcript(t) == ""

def test_clean_transcript_keeps_hallucination_phrase_inside_real_text():
    s = "O atendimento foi ótimo, obrigado."
    assert clean_transcript(s) == s
```

`tests/test_groq_transcriber.py` (testes síncronos usando `asyncio.run`, transporte falso via `httpx.MockTransport`):
- `test_sends_expected_request`: handler captura o request; após `transcribe(b"abc", "audio.webm", "audio/webm", "pt")` → assert `request.url == "https://api.groq.com/openai/v1/audio/transcriptions"`, `request.headers["authorization"] == "Bearer k"`, corpo multipart contém `b'name="model"'` e `b"whisper-large-v3-turbo"`, `b'name="language"'` e `b"pt"`, `b'name="response_format"'` e `b"json"`, `b'name="temperature"'` e `b"0"`, `b'filename="audio.webm"'` e `b"abc"`.
- `test_sends_prompt_only_when_configured`: sem prompt → `b'name="prompt"'` ausente; com `prompt="CNPJ, boleto"` → presente com o valor.
- `test_returns_stripped_text`: resposta `200 {"text": "  Olá, tudo bem? "}` → `result == TranscriptionResult(text="Olá, tudo bem?")`.
- `test_429_raises_rate_limited`: resposta 429 → `pytest.raises(ProviderRateLimited)`.
- `test_other_http_error_raises_transcription_error`: resposta 500 → `pytest.raises(TranscriptionError)` e a mensagem contém `"500"`.
- `test_network_error_raises_transcription_error`: handler levanta `httpx.ConnectError("x")` → `pytest.raises(TranscriptionError)`.

- [ ] **Step 3: Rodar e ver falhar**

Run: `.venv/bin/pytest -q`
Expected: FAIL com `ModuleNotFoundError: No module named 'app.transcriber'`.

- [ ] **Step 4: Implementar `app/transcriber.py`**

`clean_transcript`: faz `strip()`; compara a versão normalizada (minúsculas, sem pontuação final/espaços) contra um conjunto fixo: `{"legendas pela comunidade amara.org", "obrigado por assistir", "obrigado", "obrigada", "tchau", ""}` (e qualquer string só de pontuação vira `""`); se bater, retorna `""`, senão retorna o texto com `strip()`.

- [ ] **Step 5: Implementar `app/groq_transcriber.py`**

POST multipart em `{base_url}/audio/transcriptions` com `files={"file": (filename, audio, mime)}` e `data={"model", "language", "response_format": "json", "temperature": "0"}` (+ `"prompt"` se configurado). Timeout de 60 s. 429 → `ProviderRateLimited`; outro status ≥ 400 → `TranscriptionError(f"Groq respondeu {status}")`; `httpx.HTTPError` → `TranscriptionError`. Se `http` não for passado, cria um `httpx.AsyncClient` por chamada com `async with`.

- [ ] **Step 6: Rodar e ver passar**

Run: `.venv/bin/pytest -q`
Expected: todos PASS.

- [ ] **Step 7: Commit**

```bash
git add .gitignore .env.example requirements*.txt package.json app tests docs
git commit -m "feat: interface Transcriber e cliente Groq"
```

---

### Task 2: API FastAPI (`POST /api/transcribe` + estáticos)

**Files:**
- Create: `app/main.py`, `app/static/index.html` (placeholder com `<h1>Formulário por voz</h1>`; substituído na Task 4)
- Test: `tests/test_api.py`

**Interfaces:**
- Consumes: tudo de `app/transcriber.py`; `GroqTranscriber` da Task 1.
- Produces:
  - `def create_app(transcriber: Transcriber | None = None, language: str = "pt") -> FastAPI` — se `transcriber` for `None`, usa `transcriber_from_env()`.
  - `def transcriber_from_env() -> Transcriber` — lê `GROQ_API_KEY` (obrigatória; se ausente, `RuntimeError("Defina GROQ_API_KEY no arquivo .env")`), `GROQ_MODEL`, `WHISPER_PROMPT` (vazio = `None`).
  - `def filename_for_mime(mime: str) -> str | None`
  - Contrato HTTP: `POST /api/transcribe`, multipart, campo `audio`.
    - 200 `{"text": str, "provider_ms": int, "server_ms": int}`
    - 400/413/415/429/502 `{"detail": str}` (mensagens abaixo)
  - Execução: `uvicorn app.main:create_app --factory --env-file .env`

- [ ] **Step 1: Escrever testes que falham**

`tests/test_api.py` com um `FakeTranscriber` (guarda os argumentos recebidos; retorna texto configurável ou levanta a exceção configurada) e `TestClient(create_app(fake))`:
- `test_transcribes_webm`: envia `("gravacao", b"x"*100, "audio/webm;codecs=opus")` → 200, `json["text"] == "olá"`, `provider_ms` e `server_ms` são `int` ≥ 0; fake recebeu `filename == "audio.webm"`, `mime == "audio/webm"`, `language == "pt"`.
- `test_accepts_iphone_mp4`: `audio/mp4` → 200 e fake recebeu `filename == "audio.mp4"`.
- `test_filename_for_mime`: `audio/webm`, `video/webm` → `"audio.webm"`; `audio/mp4`, `video/mp4`, `audio/x-m4a` → `"audio.mp4"`; `audio/ogg` → `"audio.ogg"`; `audio/wav`, `audio/x-wav`, `audio/wave` → `"audio.wav"`; `audio/mpeg` → `"audio.mp3"`; `text/plain` → `None`. Ignora parâmetros após `;` e maiúsculas.
- `test_empty_audio_400`: corpo vazio → 400, `detail == "Áudio vazio."`, fake não foi chamado.
- `test_too_large_413`: 26 214 401 bytes → 413, `detail == "Áudio maior que 25 MB."`.
- `test_unsupported_type_415`: `text/plain` → 415, `detail == "Formato de áudio não suportado."`.
- `test_rate_limited_429`: fake levanta `ProviderRateLimited` → 429, `detail == "Limite gratuito do Groq atingido. Aguarde um minuto e tente de novo."`.
- `test_provider_error_502`: fake levanta `TranscriptionError("Groq respondeu 500")` → 502, `detail == "Falha ao transcrever. Tente de novo."` (a mensagem interna não vaza).
- `test_hallucination_returns_empty_text`: fake retorna `"Legendas pela comunidade Amara.org"` → 200, `text == ""`.
- `test_serves_index`: `GET /` → 200 e `"Formulário por voz"` no corpo.
- `test_missing_key_raises`: com `monkeypatch.delenv("GROQ_API_KEY", raising=False)`, `create_app()` → `pytest.raises(RuntimeError)`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `.venv/bin/pytest tests/test_api.py -q`
Expected: FAIL com `ModuleNotFoundError: No module named 'app.main'`.

- [ ] **Step 3: Implementar `app/main.py`**

Ordem de validação: tipo (415) → leitura → vazio (400) → tamanho (413) → transcrição. `provider_ms` mede só a chamada ao transcriber; `server_ms` mede o handler inteiro (`time.perf_counter`). Aplica `clean_transcript` ao resultado. Loga com `logging` uma linha por requisição: mime, bytes, provider_ms, status (nunca o texto). Rotas de API registradas antes de `app.mount("/", StaticFiles(directory=<app/static absoluto>, html=True))`.

- [ ] **Step 4: Rodar e ver passar**

Run: `.venv/bin/pytest -q`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add app tests
git commit -m "feat: endpoint /api/transcribe com validações"
```

---

### Task 3: Funções puras do frontend

**Files:**
- Create: `app/static/text.js`
- Test: `tests/text.test.js`

**Interfaces:**
- Produces (exports ES module de `app/static/text.js`):
  - `MIN_RECORDING_MS = 1000`, `MAX_RECORDING_MS = 300000`
  - `appendTranscript(current: string, addition: string) -> string`
  - `formatDuration(ms: number) -> string` (formato `m:ss`)
  - `isTooShort(ms: number) -> boolean`
  - `pickMimeType(isSupported: (t: string) => boolean) -> string` — primeiro suportado de `["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]`, senão `""`.

- [ ] **Step 1: Escrever testes que falham** (`node:test` + `node:assert/strict`)

- `appendTranscript("", "Olá") === "Olá"`
- `appendTranscript("Primeira parte.", "Segunda.") === "Primeira parte. Segunda."`
- `appendTranscript("Linha\n", "nova") === "Linha\nnova"` (não duplica espaço após whitespace)
- `appendTranscript("Texto", "") === "Texto"` e `appendTranscript("Texto", "   ") === "Texto"`
- `formatDuration(0) === "0:00"`, `formatDuration(42_500) === "0:42"`, `formatDuration(300_000) === "5:00"`
- `isTooShort(999) === true`, `isTooShort(1000) === false`
- `pickMimeType(t => t === "audio/mp4") === "audio/mp4"`; `pickMimeType(() => true) === "audio/webm;codecs=opus"`; `pickMimeType(() => false) === ""`

- [ ] **Step 2: Rodar e ver falhar**

Run: `npm test`
Expected: FAIL (módulo `app/static/text.js` não encontrado).

- [ ] **Step 3: Implementar `app/static/text.js`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npm test`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add app/static/text.js tests/text.test.js
git commit -m "feat: utilitários de texto e gravação do frontend"
```

---

### Task 4: Página do formulário com gravação

**Files:**
- Modify: `app/static/index.html` (substitui o placeholder)
- Create: `app/static/app.js`, `app/static/style.css`

**Interfaces:**
- Consumes: exports de `text.js` (Task 3); contrato HTTP de `/api/transcribe` (Task 2).

- [ ] **Step 1: `index.html` e `style.css`**

`<meta name="viewport" content="width=device-width, initial-scale=1">`, título "Formulário por voz", `<script type="module" src="app.js">`. Três campos, cada um com `<button class="mic" data-target="<id>">🎤</button>`, um `<span class="status">` e um `<small class="metrics">`:
- `nome` — `<input type="text">` "Nome"
- `descricao` — `<textarea rows="6">` "Descreva o problema"
- `comentarios` — `<textarea rows="6">` "Comentários adicionais"

CSS mobile-first: botão de mic com no mínimo 48×48 px; estado gravando com fundo vermelho (`.mic.recording`); botões desabilitados esmaecidos.

- [ ] **Step 2: `app.js` — máquina de estados por campo**

Estados: `idle → recording → transcribing → idle`. Regras:
- Só um campo grava/transcreve por vez: enquanto houver um ativo, os outros botões ficam `disabled`.
- Se `navigator.mediaDevices?.getUserMedia` não existir → status "Microfone indisponível: abra a página via HTTPS."
- Ao iniciar: `getUserMedia({audio: true})`; `NotAllowedError` → "Permissão de microfone negada. Libere nas configurações do navegador."; `MediaRecorder` com `pickMimeType(MediaRecorder.isTypeSupported)` (string vazia = deixar o navegador escolher). Status mostra cronômetro `formatDuration` atualizado a cada 250 ms; ao atingir `MAX_RECORDING_MS`, para sozinho.
- Ao parar (toque, limite **ou** `onstop` disparado pelo sistema — Review Focus 4): para todas as tracks do stream; monta o `Blob` com `recorder.mimeType`; se `isTooShort(duração)` → "Gravação muito curta." e volta a `idle` sem enviar.
- Envio: `FormData` com `audio` = blob; marca `t0` no momento da parada; `fetch("/api/transcribe", {method: "POST", body})`. Status "Transcrevendo…".
- Resposta 200: se `text === ""` → "Nenhuma fala detectada."; senão `field.value = appendTranscript(field.value, text)` lendo `field.value` **neste momento** (Review Focus 3) e dispara `input` event. Métricas: `Áudio 0:42 · espera 1,8 s (Groq 1,2 s)` (espera = agora − t0; Groq = `provider_ms`; números com vírgula decimal, 1 casa).
- Resposta ≠ 200: status = `detail` do JSON (fallback "Erro inesperado (<status>)."). Falha de `fetch` → "Sem conexão com o servidor." Em todos os casos o campo não é alterado e o estado volta a `idle` (Review Focus 5).

- [ ] **Step 3: Verificar que serve e que os testes continuam passando**

Run: `.venv/bin/pytest -q && npm test`
Expected: todos PASS (o teste `test_serves_index` continua achando "Formulário por voz").

- [ ] **Step 4: Verificação manual no desktop (localhost dispensa HTTPS)**

Com `.env` contendo uma `GROQ_API_KEY` válida (o usuário cria em console.groq.com → API Keys):
Run: `.venv/bin/uvicorn app.main:create_app --factory --env-file .env --port 8000` e abrir `http://localhost:8000`.
Checar: (a) ditar ~20 s em `descricao` → texto aparece e métricas são exibidas; (b) ditar de novo no mesmo campo → texto é anexado; (c) toque rápido (< 1 s) → "Gravação muito curta."; (d) gravar silêncio por ~3 s → "Nenhuma fala detectada."; (e) durante "Transcrevendo…", digitar no campo → edição preservada e texto anexado depois; (f) parar o servidor e tentar → "Sem conexão com o servidor."; (g) ícone de microfone do navegador some após cada gravação.

- [ ] **Step 5: Commit**

```bash
git add app/static
git commit -m "feat: página de formulário com ditado por campo"
```

---

### Task 5: README e teste no celular via túnel HTTPS

**Files:**
- Create: `README.md`

- [ ] **Step 1: Escrever `README.md`** (pt-BR)

Seções: o que é; pré-requisitos (Python 3.14, Node 22 só para testes); criar chave no Groq e copiar `.env.example` → `.env`; instalar (`python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt`); rodar (`.venv/bin/uvicorn app.main:create_app --factory --env-file .env --port 8000`); testes (`.venv/bin/pytest -q && npm test`); acesso pelo celular:
```bash
mkdir -p ~/.local/bin
curl -L -o ~/.local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
chmod +x ~/.local/bin/cloudflared
~/.local/bin/cloudflared tunnel --url http://localhost:8000
```
(abrir no celular a URL `https://<algo>.trycloudflare.com` impressa); limitações conhecidas (camada gratuita do Groq; alucinações em silêncio tratadas por lista fixa; texto só aparece após parar — evolução: envio por frase); como trocar de fornecedor (implementar `Transcriber` e ajustar `transcriber_from_env`).

- [ ] **Step 2: Teste no celular (com o usuário)**

Instalar `cloudflared` como no README, subir o túnel e pedir ao usuário que, no Android (e iPhone, se tiver), dite um comentário de 1–2 min em `comentarios`. Registrar as métricas exibidas (áudio, espera, Groq) e a impressão de precisão no README, seção "Resultados do POC".

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README e resultados do teste no celular"
```
