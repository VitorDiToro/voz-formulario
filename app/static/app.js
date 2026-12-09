import {
  MAX_RECORDING_MS,
  appendTranscript,
  formatDuration,
  isTooShort,
  pickMimeType,
} from "./text.js";

const buttons = [...document.querySelectorAll("button.mic")];

// Só um campo grava ou transcreve por vez.
// active = { button, state: "starting" | "recording" | "transcribing", recorder? }
let active = null;

function uiFor(button) {
  const field = button.closest(".field");
  return {
    input: document.getElementById(button.dataset.target),
    status: (text) => (field.querySelector(".status").textContent = text),
    metrics: (text) => (field.querySelector(".metrics").textContent = text),
  };
}

function render() {
  for (const b of buttons) {
    const isActive = active?.button === b;
    const recording = isActive && active.state === "recording";
    b.classList.toggle("recording", recording);
    b.setAttribute("aria-pressed", String(recording));
    // Livre: todos habilitados. Gravando: só o próprio (para parar). Iniciando/transcrevendo: nenhum.
    b.disabled = active !== null && !recording;
  }
}

function setActive(value) {
  active = value;
  render();
}

function seconds(ms) {
  return `${(ms / 1000).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} s`;
}

async function startRecording(button) {
  const ui = uiFor(button);
  ui.metrics("");

  if (!navigator.mediaDevices?.getUserMedia) {
    ui.status("Microfone indisponível: abra a página via HTTPS.");
    return;
  }
  if (typeof MediaRecorder === "undefined") {
    ui.status("Este navegador não suporta gravação de áudio.");
    return;
  }

  setActive({ button, state: "starting" });
  ui.status("Abrindo o microfone…");

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    ui.status(
      err?.name === "NotAllowedError"
        ? "Permissão de microfone negada. Libere nas configurações do navegador."
        : "Não foi possível acessar o microfone.",
    );
    setActive(null);
    return;
  }

  const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  const startedAt = performance.now();

  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };

  const timer = setInterval(() => {
    const elapsed = performance.now() - startedAt;
    ui.status(`Gravando ${formatDuration(elapsed)} — toque em 🎤 para terminar`);
    if (elapsed >= MAX_RECORDING_MS) stop();
  }, 250);

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  // Dispara tanto no toque do usuário quanto quando o sistema encerra a gravação
  // (celular bloqueado, microfone revogado, limite de tempo).
  recorder.onstop = () => {
    const stoppedAt = performance.now();
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    const durationMs = stoppedAt - startedAt;
    const type = recorder.mimeType || mimeType || "audio/webm";
    finishRecording(button, new Blob(chunks, { type }), durationMs, stoppedAt);
  };

  for (const track of stream.getAudioTracks()) {
    track.addEventListener("ended", stop);
  }

  recorder.start(1000);
  setActive({ button, state: "recording", recorder });
  ui.status(`Gravando ${formatDuration(0)} — toque em 🎤 para terminar`);
}

async function finishRecording(button, blob, durationMs, stoppedAt) {
  const ui = uiFor(button);

  if (isTooShort(durationMs) || blob.size === 0) {
    ui.status("Gravação muito curta.");
    setActive(null);
    return;
  }

  setActive({ button, state: "transcribing" });
  ui.status("Transcrevendo…");

  const body = new FormData();
  body.append("audio", blob, "gravacao");

  let response;
  try {
    response = await fetch("/api/transcribe", { method: "POST", body });
  } catch {
    ui.status("Sem conexão com o servidor.");
    setActive(null);
    return;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // corpo não-JSON: tratado abaixo como erro inesperado
  }

  if (!response.ok || data === null) {
    ui.status(
      typeof data?.detail === "string" ? data.detail : `Erro inesperado (${response.status}).`,
    );
    setActive(null);
    return;
  }

  const waitMs = performance.now() - stoppedAt;
  ui.metrics(
    `Áudio ${formatDuration(durationMs)} · espera ${seconds(waitMs)} (Groq ${seconds(data.provider_ms)})`,
  );

  if (!data.text) {
    ui.status("Nenhuma fala detectada.");
  } else {
    // Lê o valor atual do campo agora, preservando o que foi digitado durante a transcrição.
    ui.input.value = appendTranscript(ui.input.value, data.text);
    ui.input.dispatchEvent(new Event("input", { bubbles: true }));
    ui.status("");
  }
  setActive(null);
}

for (const button of buttons) {
  button.addEventListener("click", () => {
    if (active === null) {
      startRecording(button);
    } else if (active.button === button && active.state === "recording") {
      active.recorder.stop();
    }
  });
}
