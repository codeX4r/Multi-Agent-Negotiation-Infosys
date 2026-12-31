# System architecture

```mermaid
flowchart LR
  User --> Browser[Next.js browser application]
  Browser --> Stores[Zustand UI, config, and active-session stores]
  Stores --> Hook[useSimulation]
  Hook -->|custom configuration| Local[Browser negotiation engine]
  Hook -->|built-in Simulation| Stream[POST /api/v1/negotiate/run/stream]
  Hook -->|built-in Practice AI turn| Step[POST /api/v1/negotiate/step]
  Hook -->|Practice support| PracticeAPI[Intent, mediation, deadlock, analysis]
  Stream --> API[FastAPI routers and Pydantic validation]
  Step --> API
  PracticeAPI --> API
  API --> Engine[Backend orchestrator and decision engine]
  Engine --> Provider[LLM provider adapters]
  Engine --> Rules[Validated safe fallback and offline evaluation]
  API --> Wording[Separate wording endpoint and engine]
  API --> Sessions[Session service]
  Sessions --> Mongo[(Optional MongoDB)]
  Browser -->|save or browse sessions| API
  Browser --> VoiceAPI[Voice REST and WebSocket routes]
  VoiceAPI --> Deepgram[Deepgram STT and TTS]
  Browser --> Export[Client-side JSON, CSV, and PDF]
  Browser --> Replay[Replay, perspectives, local snapshot forks]
```

Custom configurations use the browser engine. Built-in Simulation streams a
complete run from the backend, including transcript, round metrics, and turn
text events. Built-in Practice requests each AI turn from the backend while
the browser holds the public session state and human turns.

The backend runs complete simulations without MongoDB and attempts session
saves in the background. Session routes require a live MongoDB connection.
Voice routes require a Deepgram key. Replay uses browser transcript data;
forking is available only when the browser engine recorded a running snapshot.
