# Voice API flow

The voice routes proxy audio to Deepgram and do not require MongoDB. Configure
`DEEPGRAM_API_KEY` on the backend before using transcription or speech output.

```mermaid
sequenceDiagram
  actor User
  participant Browser as Arena voice controls
  participant API as FastAPI voice router
  participant DG as Deepgram
  User->>Browser: Record or request spoken response
  alt Batch transcription
    Browser->>API: POST /api/v1/voice/transcribe with audio body
    API->>DG: Nova-3 transcription request
    DG-->>API: Transcript
    API-->>Browser: Transcript and language
  else Live transcription
    Browser->>API: WebSocket /api/v1/voice/stream
    API->>DG: Stream browser PCM audio
    DG-->>API: Interim and final transcript events
    API-->>Browser: Relay transcription events
  else Buffered speech
    Browser->>API: POST /api/v1/voice/speak
    API->>DG: Aura-2 synthesis request
    DG-->>API: MP3 audio
    API-->>Browser: Buffered MP3 response
  else Streamed speech
    Browser->>API: GET /api/v1/voice/speak/stream
    API->>DG: Aura-2 synthesis request
    DG-->>API: MP3 audio chunks
    API-->>Browser: Streaming MP3 response
  end
```

`GET /api/v1/voice/status` reports whether voice is configured without
returning the API key. Audio transcription rejects an empty body and clips
larger than 10 MB. Synthesis accepts text up to 2,000 characters. Provider
errors return an explicit HTTP error response.
