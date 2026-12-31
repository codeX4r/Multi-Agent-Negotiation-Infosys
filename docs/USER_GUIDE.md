# User guide

This guide explains the implemented browser workflow for running, practicing,
reviewing, and saving negotiations.

## Start a negotiation

From Home, choose **Start new negotiation**, select **Simulation** (watch AI parties) or **Practice** (take a party seat), select a built-in scenario, configure the table, review the briefing, then enter the Arena. **Quick demo** starts the preset vendor example. **Saved sessions** opens a modal backed by the session API and therefore needs MongoDB.

## During the negotiation

The Arena displays a transcript and current terms. Practice offers actions for the human turn; built-in scenarios request AI responses from the backend. Simulation runs the complete configured negotiation through `/api/v1/negotiate/run/stream` and renders transcript, turn-text, and round-metric events as they arrive. Custom scenarios use the browser engine.

The Arena exposes pause/resume and finish controls. Some metrics depend on the selected execution path and returned data. When the backend uses an LLM, it sends the acting agent's private profile in the provider prompt.

## Review, replay, and save

Outcome shows the result and available analytics. Use the export menu to download JSON, CSV, or PDF. The active session is held in browser memory; refreshing or closing the page does not restore it. Session saving is best-effort for completed Practice sessions and full backend runs; **Save and exit** manually submits the current session. Session history requires MongoDB.

Replay supports timeline scrubbing, timed playback, previous and next turn controls, round jumps, participant perspective selection, transcript review, and concession-change review. Open Replay from an active outcome or a saved session.

Forking is available only when replay data has a running browser-engine snapshot. Forking from that point starts a new Arena session. Backend Simulation results and archived saved sessions do not include engine snapshots, so their replays remain read-only. Replay does not export reports; use the Outcome export menu. Treat additional Replay Lab ideas in the design sketches as proposals rather than shipped features.
