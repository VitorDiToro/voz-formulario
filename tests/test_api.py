import pytest
from fastapi.testclient import TestClient

from app.main import create_app, filename_for_mime
from app.transcriber import ProviderRateLimited, TranscriptionError, TranscriptionResult


class FakeTranscriber:
    def __init__(self, text: str = "olá", error: Exception | None = None):
        self.text = text
        self.error = error
        self.calls: list[dict] = []

    async def transcribe(self, audio, filename, mime, language):
        self.calls.append(dict(audio=audio, filename=filename, mime=mime, language=language))
        if self.error:
            raise self.error
        return TranscriptionResult(text=self.text)


def post(fake: FakeTranscriber, content: bytes, mime: str):
    client = TestClient(create_app(fake))
    return client.post("/api/transcribe", files={"audio": ("gravacao", content, mime)})


def test_transcribes_webm():
    fake = FakeTranscriber()
    r = post(fake, b"x" * 100, "audio/webm;codecs=opus")
    assert r.status_code == 200
    body = r.json()
    assert body["text"] == "olá"
    for key in ("provider_ms", "server_ms"):
        assert isinstance(body[key], int) and body[key] >= 0
    (call,) = fake.calls
    assert call["filename"] == "audio.webm"
    assert call["mime"] == "audio/webm"
    assert call["language"] == "pt"
    assert call["audio"] == b"x" * 100


def test_accepts_iphone_mp4():
    fake = FakeTranscriber()
    r = post(fake, b"x" * 100, "audio/mp4")
    assert r.status_code == 200
    assert fake.calls[0]["filename"] == "audio.mp4"


@pytest.mark.parametrize("mime,expected", [
    ("audio/webm", "audio.webm"),
    ("video/webm", "audio.webm"),
    ("Audio/WebM; codecs=opus", "audio.webm"),
    ("audio/mp4", "audio.mp4"),
    ("video/mp4", "audio.mp4"),
    ("audio/x-m4a", "audio.mp4"),
    ("audio/ogg", "audio.ogg"),
    ("audio/wav", "audio.wav"),
    ("audio/x-wav", "audio.wav"),
    ("audio/wave", "audio.wav"),
    ("audio/mpeg", "audio.mp3"),
    ("text/plain", None),
])
def test_filename_for_mime(mime, expected):
    assert filename_for_mime(mime) == expected


def test_empty_audio_400():
    fake = FakeTranscriber()
    r = post(fake, b"", "audio/webm")
    assert r.status_code == 400
    assert r.json()["detail"] == "Áudio vazio."
    assert fake.calls == []


def test_too_large_413():
    fake = FakeTranscriber()
    r = post(fake, b"x" * 26_214_401, "audio/webm")
    assert r.status_code == 413
    assert r.json()["detail"] == "Áudio maior que 25 MB."
    assert fake.calls == []


def test_unsupported_type_415():
    fake = FakeTranscriber()
    r = post(fake, b"hello", "text/plain")
    assert r.status_code == 415
    assert r.json()["detail"] == "Formato de áudio não suportado."
    assert fake.calls == []


def test_rate_limited_429():
    r = post(FakeTranscriber(error=ProviderRateLimited("429")), b"x", "audio/webm")
    assert r.status_code == 429
    assert r.json()["detail"] == "Limite gratuito do Groq atingido. Aguarde um minuto e tente de novo."


def test_provider_error_502():
    r = post(FakeTranscriber(error=TranscriptionError("Groq respondeu 500")), b"x", "audio/webm")
    assert r.status_code == 502
    assert r.json()["detail"] == "Falha ao transcrever. Tente de novo."


def test_hallucination_returns_empty_text():
    r = post(FakeTranscriber(text="Legendas pela comunidade Amara.org"), b"x", "audio/webm")
    assert r.status_code == 200
    assert r.json()["text"] == ""


def test_serves_index():
    r = TestClient(create_app(FakeTranscriber())).get("/")
    assert r.status_code == 200
    assert "Formulário por voz" in r.text


def test_missing_key_raises(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        create_app()
