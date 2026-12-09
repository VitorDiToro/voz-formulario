import asyncio

import httpx
import pytest

from app.groq_transcriber import GroqTranscriber
from app.transcriber import ProviderRateLimited, TranscriptionError, TranscriptionResult


def make(handler, **kwargs):
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return GroqTranscriber(api_key="k", http=http, **kwargs)


def run(t: GroqTranscriber):
    return asyncio.run(t.transcribe(b"abc", "audio.webm", "audio/webm", "pt"))


def capture():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        request.read()
        seen.append(request)
        return httpx.Response(200, json={"text": "ok"})

    return seen, handler


def test_sends_expected_request():
    seen, handler = capture()
    run(make(handler))
    (req,) = seen
    assert str(req.url) == "https://api.groq.com/openai/v1/audio/transcriptions"
    assert req.method == "POST"
    assert req.headers["authorization"] == "Bearer k"
    body = req.content
    for part in [b'name="model"', b"whisper-large-v3-turbo",
                 b'name="language"', b"pt",
                 b'name="response_format"', b"json",
                 b'name="temperature"', b"0",
                 b'filename="audio.webm"', b"abc"]:
        assert part in body, part


def test_sends_prompt_only_when_configured():
    seen, handler = capture()
    run(make(handler))
    assert b'name="prompt"' not in seen[0].content

    seen, handler = capture()
    run(make(handler, prompt="CNPJ, boleto"))
    assert b'name="prompt"' in seen[0].content
    assert b"CNPJ, boleto" in seen[0].content


def test_returns_stripped_text():
    t = make(lambda r: httpx.Response(200, json={"text": "  Olá, tudo bem? "}))
    assert run(t) == TranscriptionResult(text="Olá, tudo bem?")


def test_429_raises_rate_limited():
    t = make(lambda r: httpx.Response(429, json={"error": "rate"}))
    with pytest.raises(ProviderRateLimited):
        run(t)


def test_other_http_error_raises_transcription_error():
    t = make(lambda r: httpx.Response(500, text="boom"))
    with pytest.raises(TranscriptionError) as exc:
        run(t)
    assert not isinstance(exc.value, ProviderRateLimited)
    assert "500" in str(exc.value)


def test_network_error_raises_transcription_error():
    def handler(request):
        raise httpx.ConnectError("x")

    with pytest.raises(TranscriptionError):
        run(make(handler))
