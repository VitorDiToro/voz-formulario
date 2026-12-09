"""Contrato comum a qualquer fornecedor de transcrição."""

import string
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class TranscriptionResult:
    text: str


class TranscriptionError(Exception):
    """Falha ao transcrever (rede, erro do fornecedor etc.)."""


class ProviderRateLimited(TranscriptionError):
    """O fornecedor recusou por limite de uso (HTTP 429)."""


class Transcriber(Protocol):
    async def transcribe(
        self, audio: bytes, filename: str, mime: str, language: str
    ) -> TranscriptionResult: ...


# Frases que o Whisper costuma "inventar" em pt quando o áudio é só silêncio/ruído.
_KNOWN_HALLUCINATIONS = {
    "legendas pela comunidade amara.org",
    "obrigado por assistir",
    "obrigado",
    "obrigada",
    "tchau",
    "",
}

_TRAILING = string.punctuation + string.whitespace


def clean_transcript(text: str) -> str:
    stripped = text.strip()
    normalized = stripped.lower().rstrip(_TRAILING)
    if normalized in _KNOWN_HALLUCINATIONS:
        return ""
    return stripped
