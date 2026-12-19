# User guide

## Start a negotiation

From Home, choose **Start new negotiation**, select **Simulation** (watch AI parties) or **Practice** (take a party seat), select a built-in scenario, configure the table, review the briefing, then enter the Arena. **Quick demo** starts the preset vendor example. **Saved sessions** opens a modal backed by the session API and therefore needs MongoDB.

## During the negotiation

The Arena displays a transcript and current terms. Practice offers actions for the human turn; built-in scenarios request AI responses from the backend. Simulation runs the complete configured negotiation through `/api/v1/negotiate/run` and plays back the returned transcript. Custom scenarios use the browser engine.

The Arena exposes pause/resume and finish controls. Some controls and reasoning/metrics depend on the selected path and the data returned by that engine. Private goals and walk-away information are configuration data; when the backend uses an LLM, the acting agent's private profile is sent in its provider prompt.

## Review and save

Outcome shows the result and available analytics. Use the export menu to download JSON, CSV, or PDF. The active session is held in browser memory; refreshing or closing the page does not restore it. Session saving is best-effort for completed Practice sessions and full backend runs; **Save and exit** manually submits the current session. Session history requires MongoDB.

Replay is reachable from Outcome, but its timeline, playback, perspective, fork, and export controls are placeholders in the current `ReplayScreen`. Treat the Replay Lab visuals in the design sketches as proposed UI, not working behavior.
