// Funções puras usadas pela página (testadas com `npm test`).

export const MIN_RECORDING_MS = 1000;
export const MAX_RECORDING_MS = 300000;

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus", // Chrome/Android, Firefox
  "audio/mp4", // Safari/iPhone
  "audio/ogg;codecs=opus",
];

export function appendTranscript(current, addition) {
  const text = addition.trim();
  if (!text) return current;
  if (!current || /\s$/.test(current)) return current + text;
  return `${current} ${text}`;
}

export function formatDuration(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function isTooShort(ms) {
  return ms < MIN_RECORDING_MS;
}

export function pickMimeType(isSupported) {
  return PREFERRED_MIME_TYPES.find((t) => isSupported(t)) ?? "";
}
