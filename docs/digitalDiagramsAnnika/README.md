# Concept and wireframe images

These PNGs are preserved design references produced from earlier sketches. They are not implementation diagrams and do not define the current UI or backend contract. The maintained as-built diagrams are in [../diagram/](../diagram/README.md); the current navigation and feature behavior is in [User guide](../USER_GUIDE.md).

| Image | What it sketches | Implementation note |
| --- | --- | --- |
| `01_features_list.png` | Arena controls, personality/skill, climate, and proposed metrics | A mixed wishlist; some controls and visual indicators are not present in the current UI |
| `02_navigation.png` | Home through mode, scenario, setup, briefing, arena, outcome, replay | The main screen flow exists. Replay supports transcript playback and perspectives; forking is limited to browser-engine snapshots |
| `03_high_level_architecture.png` | Orchestrator, state store, agent, evaluation, emotion, coach, and reporting blocks | Concept only; use [System architecture](../SYSTEM_ARCHITECTURE.md) for actual components |
| `04_arena_low_level_design.png` | Transcript, round table, metrics, input, voice controls | Layout proposal; it does not specify current React components or API behavior |
| `05_scenario_agent_setup.png` | Scenario cards, climate, event frequency, and Mind Reveal | Setup illustration; current fields are defined by frontend scenario/config source |
| `negotiation_arena_ui_wireframes.png` | Combined low-fidelity screen mockups | Illustrative only; controls and content can differ from the shipped UI |

Some labels in the artwork (voice mode, emotional metrics, and additional forked replay concepts) should not be assumed to match current behavior. Confirm user-visible behavior in `frontend/src/features/` and backend behavior in `backend/app/` before documenting it as implemented.
