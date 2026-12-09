// Envio do áudio ao servidor e tradução da resposta em mensagem para a pessoa.

export const UPLOAD_TIMEOUT_MS = 90000;

/**
 * @returns {Promise<{ ok: true, text: string, providerMs: number } | { ok: false, message: string }>}
 */
export async function uploadAudio(
  blob,
  { fetchImpl = (...args) => fetch(...args), timeoutMs = UPLOAD_TIMEOUT_MS } = {},
) {
  const body = new FormData();
  body.append("audio", blob, "gravacao");

  let response;
  try {
    response = await fetchImpl("/api/transcribe", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      return { ok: false, message: "O servidor demorou demais para responder. Tente de novo." };
    }
    return { ok: false, message: "Sem conexão com o servidor." };
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // corpo não-JSON: tratado abaixo
  }

  if (!response.ok || data === null) {
    return {
      ok: false,
      message: typeof data?.detail === "string" ? data.detail : `Erro inesperado (${response.status}).`,
    };
  }
  return { ok: true, text: data.text ?? "", providerMs: data.provider_ms };
}
