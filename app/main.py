"""Servidor do POC: recebe áudio do navegador e devolve o texto transcrito."""

import logging
import os
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles

from app.groq_transcriber import GroqTranscriber
from app.transcriber import (
    ProviderRateLimited,
    Transcriber,
    TranscriptionError,
    clean_transcript,
)

log = logging.getLogger("voz_formulario")

MAX_AUDIO_BYTES = 25 * 1024 * 1024
STATIC_DIR = Path(__file__).resolve().parent / "static"

_FILENAMES = {
    "audio/webm": "audio.webm",
    "video/webm": "audio.webm",
    "audio/mp4": "audio.mp4",
    "video/mp4": "audio.mp4",
    "audio/x-m4a": "audio.mp4",
    "audio/ogg": "audio.ogg",
    "audio/wav": "audio.wav",
    "audio/x-wav": "audio.wav",
    "audio/wave": "audio.wav",
    "audio/mpeg": "audio.mp3",
}


def _base_mime(mime: str) -> str:
    return mime.split(";", 1)[0].strip().lower()


def filename_for_mime(mime: str) -> str | None:
    return _FILENAMES.get(_base_mime(mime))


def transcriber_from_env() -> Transcriber:
    api_key = os.environ.get("GROQ_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Defina GROQ_API_KEY no arquivo .env")
    return GroqTranscriber(
        api_key=api_key,
        model=os.environ.get("GROQ_MODEL", "").strip() or "whisper-large-v3-turbo",
        prompt=os.environ.get("WHISPER_PROMPT", "").strip() or None,
    )


def create_app(transcriber: Transcriber | None = None, language: str = "pt") -> FastAPI:
    logging.basicConfig(level=logging.INFO)
    if transcriber is None:
        transcriber = transcriber_from_env()

    app = FastAPI(title="Formulário por voz")

    @app.post("/api/transcribe")
    async def transcribe(audio: UploadFile) -> dict:
        started = time.perf_counter()
        mime = _base_mime(audio.content_type or "")
        filename = filename_for_mime(mime)
        if filename is None:
            raise HTTPException(415, "Formato de áudio não suportado.")

        data = await audio.read()
        if not data:
            raise HTTPException(400, "Áudio vazio.")
        if len(data) > MAX_AUDIO_BYTES:
            raise HTTPException(413, "Áudio maior que 25 MB.")

        provider_started = time.perf_counter()
        try:
            result = await transcriber.transcribe(data, filename, mime, language)
        except ProviderRateLimited:
            log.warning("transcribe mime=%s bytes=%d status=429", mime, len(data))
            raise HTTPException(
                429, "Limite gratuito do Groq atingido. Aguarde um minuto e tente de novo."
            )
        except TranscriptionError as exc:
            log.error("transcribe mime=%s bytes=%d status=502 error=%s", mime, len(data), exc)
            raise HTTPException(502, "Falha ao transcrever. Tente de novo.")
        provider_ms = round((time.perf_counter() - provider_started) * 1000)

        text = clean_transcript(result.text)
        server_ms = round((time.perf_counter() - started) * 1000)
        log.info(
            "transcribe mime=%s bytes=%d provider_ms=%d server_ms=%d status=200",
            mime, len(data), provider_ms, server_ms,
        )
        return {"text": text, "provider_ms": provider_ms, "server_ms": server_ms}

    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
    return app
