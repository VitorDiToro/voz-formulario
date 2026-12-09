import { test } from "node:test";
import assert from "node:assert/strict";

import { uploadAudio } from "../app/static/api.js";

const blob = new Blob(["abc"], { type: "audio/webm" });

function json(status, body) {
  return async () => new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json" },
  });
}

test("200 returns text and provider time", async () => {
  const r = await uploadAudio(blob, { fetchImpl: json(200, { text: "olá", provider_ms: 1200, server_ms: 1300 }) });
  assert.deepEqual(r, { ok: true, text: "olá", providerMs: 1200 });
});

test("posts multipart with field 'audio' to /api/transcribe", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return json(200, { text: "", provider_ms: 1 })(); };
  await uploadAudio(blob, { fetchImpl });
  assert.equal(seen.url, "/api/transcribe");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.body.get("audio").size, 3);
});

test("error response shows the server's detail", async () => {
  const r = await uploadAudio(blob, { fetchImpl: json(429, { detail: "Limite gratuito do Groq atingido." }) });
  assert.deepEqual(r, { ok: false, message: "Limite gratuito do Groq atingido." });
});

test("error response without usable detail shows the status", async () => {
  const fetchImpl = async () => new Response("<html>oops</html>", { status: 500 });
  const r = await uploadAudio(blob, { fetchImpl });
  assert.deepEqual(r, { ok: false, message: "Erro inesperado (500)." });
});

test("network failure shows no-connection message", async () => {
  const fetchImpl = async () => { throw new TypeError("Failed to fetch"); };
  const r = await uploadAudio(blob, { fetchImpl });
  assert.deepEqual(r, { ok: false, message: "Sem conexão com o servidor." });
});

test("a request that never answers times out with a clear message", async () => {
  const fetchImpl = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  });
  // AbortSignal.timeout não mantém o processo do Node vivo; este timer mantém.
  const keepAlive = setTimeout(() => {}, 5000);
  const r = await uploadAudio(blob, { fetchImpl, timeoutMs: 20 });
  clearTimeout(keepAlive);
  assert.deepEqual(r, { ok: false, message: "O servidor demorou demais para responder. Tente de novo." });
});
