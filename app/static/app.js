import {
  MAX_RECORDING_MS,
  appendTranscript,
  formatDuration,
  isTooShort,
  pickMimeType,
} from "./text.js";
import { uploadAudio } from "./api.js";
import { startCapture } from "./recorder.js";

const buttons = [...document.querySelectorAll("button.mic")];

// Só um campo grava ou transcreve por vez.
// active = { button, state: "starting" | "recording" | "transcribing", stop? }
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

const CAPTURE_MESSAGES = {
  denied: "Permissão de microfone negada. Libere nas configurações do navegador.",
  unavailable: "Não foi possível acessar o microfone.",
  "start-failed": "Não foi possível iniciar a gravação.",
};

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

  const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
  let capture;
  try {
    capture = await startCapture({
      getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      createRecorder: (stream) => new MediaRecorder(stream, mimeType ? { mimeType } : undefined),
      pageEvents: document,
    });
  } catch (err) {
    ui.status(CAPTURE_MESSAGES[err?.code] ?? CAPTURE_MESSAGES["start-failed"]);
    setActive(null);
    return;
  }

  const startedAt = performance.now();
  const showElapsed = (elapsed) =>
    ui.status(`Gravando ${formatDuration(elapsed)} — toque em 🎤 para terminar`);
  const timer = setInterval(() => {
    const elapsed = performance.now() - startedAt;
    showElapsed(elapsed);
    if (elapsed >= MAX_RECORDING_MS) capture.stop();
  }, 250);

  setActive({ button, state: "recording", stop: capture.stop });
  showElapsed(0);

  // Resolve tanto no toque do usuário quanto quando a gravação é encerrada sozinha
  // (limite de tempo, celular bloqueado, troca de app, microfone revogado).
  const { blob, durationMs, stoppedAt } = await capture.done;
  clearInterval(timer);
  await finishRecording(button, blob, durationMs, stoppedAt);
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

  const result = await uploadAudio(blob);
  if (!result.ok) {
    ui.status(result.message);
    setActive(null);
    return;
  }

  const waitMs = performance.now() - stoppedAt;
  ui.metrics(
    `Áudio ${formatDuration(durationMs)} · espera ${seconds(waitMs)} (Groq ${seconds(result.providerMs)})`,
  );

  if (!result.text) {
    ui.status("Nenhuma fala detectada.");
  } else {
    // Lê o valor atual do campo agora, preservando o que foi digitado durante a transcrição.
    ui.input.value = appendTranscript(ui.input.value, result.text);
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
      active.stop();
    }
  });
}
