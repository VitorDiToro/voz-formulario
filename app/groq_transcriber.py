"""Transcrição via API do Groq (compatível com a API de áudio da OpenAI)."""

import httpx

from app.transcriber import ProviderRateLimited, TranscriptionError, TranscriptionResult

_TIMEOUT_SECONDS = 60.0


class GroqTranscriber:
    def __init__(
        self,
        api_key: str,
        model: str = "whisper-large-v3-turbo",
        base_url: str = "https://api.groq.com/openai/v1",
        http: httpx.AsyncClient | None = None,
        prompt: str | None = None,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._url = f"{base_url.rstrip('/')}/audio/transcriptions"
        self._http = http
        self._prompt = prompt

    async def transcribe(
        self, audio: bytes, filename: str, mime: str, language: str
    ) -> TranscriptionResult:
        data = {
            "model": self._model,
            "language": language,
            "response_format": "json",
            "temperature": "0",
        }
        if self._prompt:
            data["prompt"] = self._prompt

        try:
            if self._http is not None:
                response = await self._post(self._http, audio, filename, mime, data)
            else:
                async with httpx.AsyncClient() as http:
                    response = await self._post(http, audio, filename, mime, data)
        except httpx.HTTPError as exc:
            raise TranscriptionError(f"Falha de rede ao chamar o Groq: {exc!r}") from exc

        if response.status_code == 429:
            raise ProviderRateLimited("Groq respondeu 429")
        if response.status_code >= 400:
            raise TranscriptionError(f"Groq respondeu {response.status_code}")

        return TranscriptionResult(text=response.json().get("text", "").strip())

    async def _post(
        self, http: httpx.AsyncClient, audio: bytes, filename: str, mime: str, data: dict
    ) -> httpx.Response:
        return await http.post(
            self._url,
            headers={"Authorization": f"Bearer {self._api_key}"},
            files={"file": (filename, audio, mime)},
            data=data,
            timeout=_TIMEOUT_SECONDS,
        )
