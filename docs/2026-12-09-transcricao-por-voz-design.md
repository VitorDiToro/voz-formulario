# POC: preenchimento de formulário por voz — design

Data: 2026-12-09 · Status: aprovado

## Intenção
Permitir que a pessoa preencha campos de um formulário falando em vez de digitar,
principalmente pelo celular. Foco em campos abertos com comentários longos (até ~2 min
de fala). O POC serve para validar a ideia (precisão em pt-BR, tempo de espera, custo)
antes de levar a funcionalidade ao sistema real, que é em TypeScript.

## Objetivos
- Página web aberta no celular com alguns campos, cada um com um botão de microfone.
- Tocar em 🎤 grava; tocar de novo para e envia; o texto transcrito é inserido no campo.
- Transcrição feita no servidor (Python) via Groq, com custo zero no POC (camada gratuita).
- Medir e exibir: duração do áudio, tempo de transcrição no Groq e espera total percebida.

## Não-objetivos (por agora)
- Transcrição ao vivo, palavra por palavra ou frase por frase (opções 2 e 3; a 2 é a
  evolução natural se a espera incomodar).
- Fala livre preenchendo vários campos (exigiria LLM).
- Autenticação, persistência, deploy em produção, migração para TS.

## Anti-objetivos (falharia mesmo "funcionando")
- Chave da API exposta no navegador.
- Guardar áudio ou texto dos usuários no servidor.
- Acoplar o código ao Groq a ponto de não dar para trocar de fornecedor.

## Restrições
- Celular só libera microfone em HTTPS → túnel HTTPS para testar.
- Android (Chrome) grava em webm/opus; iPhone (Safari) em mp4/aac — ambos aceitos pelo Groq.
- Camada gratuita do Groq tem limites de requisições/minutos; cobrança mínima de 10 s por
  requisição no plano pago.
- Máquina local sem GPU; Python do sistema é 3.14.

## Abordagens consideradas
1. **Gravar e enviar no final (escolhida).** Mais simples, mais barata, melhor precisão
   (modelo vê o contexto todo). Contra: nada aparece enquanto a pessoa fala.
2. Envio por frase (detecção de pausa no navegador + mesma API). Texto cresce enquanto fala;
   um pouco mais complexa. Fica como próximo passo se a espera da opção 1 incomodar.
3. Streaming real (Deepgram/AssemblyAI/Azure). Melhor experiência, mais complexa, mais cara
   e presa ao protocolo do fornecedor.
- Servidor próprio (faster-whisper) descartado para o POC: sem GPU não acompanha, e GPU tem
  custo fixo que só compensa com volume. Como o Groq roda o mesmo Whisper aberto, o POC já
  mostra a qualidade que um servidor próprio teria.

Decidido com o usuário: opção 1, fornecedor Groq.

## Desenho

```
celular (navegador)                 servidor Python                 Groq
┌──────────────────────┐  HTTPS   ┌─────────────────────────┐     ┌───────────────────────┐
│ página com campos    │ ───────▶ │ POST /api/transcribe    │ ──▶ │ whisper-large-v3-turbo│
│ 🎤 MediaRecorder     │  áudio   │ Transcriber (interface) │ ◀── │ language=pt           │
│ texto inserido       │ ◀─────── │  └ GroqTranscriber      │     └───────────────────────┘
└──────────────────────┘  JSON    └─────────────────────────┘
```

- **Frontend:** um HTML estático com JS puro (sem build), servido pelo próprio backend.
  Estados do botão: parado → gravando (com cronômetro) → transcrevendo → parado.
  O texto é **anexado** ao conteúdo do campo, permitindo ditar em várias partes e editar.
  Limite de gravação de 5 min. Mensagens claras para: microfone negado, limite do Groq (429),
  falha de rede.
- **Backend:** FastAPI. `POST /api/transcribe` recebe o áudio (multipart) e devolve
  `{text, provider_ms, server_ms}`. Áudio processado só em memória. A duração do áudio e a
  espera total percebida são medidas no navegador (é lá que a espera é sentida).
- **Fornecedor isolado:** interface `Transcriber.transcribe(audio, mime, language)`;
  `GroqTranscriber` é a única implementação no POC. Escolha por variável de ambiente.
- **Configuração:** `GROQ_API_KEY` em `.env` (fora do controle de versão).
- **HTTPS para o celular:** Cloudflare quick tunnel (`cloudflared`, sem conta).
- **Ambiente Python:** `venv` + `pip` com o Python 3.14 do sistema (`uv` não está instalado;
  as dependências escolhidas não têm extensões nativas problemáticas).

## Como saber se deu certo
- No celular (Android e, se possível, iPhone), ditar um comentário de 1–2 min em pt-BR e
  ver o texto no campo poucos segundos após parar.
- Precisão boa o bastante para que correções manuais sejam raras.
- Números de latência registrados para decidir se vale ir para a opção 2.

## Deixado para quem implementar
- Estrutura de pastas, nomes, testes (mínimos: backend com transcriber falso).
- Uso do SDK `groq` ou chamada HTTP direta.
- Uso do parâmetro `prompt` do Whisper para vocabulário do domínio (opcional).
