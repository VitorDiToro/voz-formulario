// Ciclo de vida de uma gravação: abre o microfone, grava e libera o microfone ao terminar.
// As dependências do navegador são injetadas para poder testar com `npm test`.

export class CaptureError extends Error {
  // code: "denied" (permissão negada) | "unavailable" (sem microfone) | "start-failed"
  constructor(code, cause) {
    super(code);
    this.name = "CaptureError";
    this.code = code;
    this.cause = cause;
  }
}

/**
 * @returns {Promise<{ stop: () => void, done: Promise<{ blob: Blob, durationMs: number, stoppedAt: number }> }>}
 */
export async function startCapture({
  getUserMedia,
  createRecorder,
  pageEvents,
  now = () => performance.now(),
}) {
  let stream;
  try {
    stream = await getUserMedia();
  } catch (err) {
    throw new CaptureError(err?.name === "NotAllowedError" ? "denied" : "unavailable", err);
  }

  const releaseMic = () => stream.getTracks().forEach((t) => t.stop());
  const tracks = stream.getAudioTracks();
  const chunks = [];

  let recorder;
  try {
    recorder = createRecorder(stream);
    recorder.addEventListener("dataavailable", (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });
    recorder.start(1000);
  } catch (err) {
    releaseMic();
    throw new CaptureError("start-failed", err);
  }

  const startedAt = now();

  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  // Celular bloqueado ou troca de app: encerra e envia o que já foi gravado.
  const onVisibilityChange = () => {
    if (pageEvents.hidden) stop();
  };

  pageEvents.addEventListener("visibilitychange", onVisibilityChange);
  pageEvents.addEventListener("pagehide", stop);
  for (const track of tracks) {
    track.addEventListener("ended", stop); // microfone revogado/desconectado
    track.addEventListener("mute", stop); // iOS: captura interrompida pelo sistema
  }

  const done = new Promise((resolve) => {
    recorder.addEventListener(
      "stop",
      () => {
        const stoppedAt = now();
        pageEvents.removeEventListener("visibilitychange", onVisibilityChange);
        pageEvents.removeEventListener("pagehide", stop);
        for (const track of tracks) {
          track.removeEventListener("ended", stop);
          track.removeEventListener("mute", stop);
        }
        releaseMic();
        resolve({
          blob: new Blob(chunks, { type: recorder.mimeType || "audio/webm" }),
          durationMs: stoppedAt - startedAt,
          stoppedAt,
        });
      },
      { once: true },
    );
  });

  return { stop, done };
}
