# Built-in scenarios

Backend scenario IDs and issue sets are defined by `SCENARIO_ISSUES` in `backend/app/models/negotiation.py`; default parties and values are created in `backend/app/engine/scenarios.py`. The browser has display labels and editable templates in `frontend/src/engine/scenarios.ts` and `frontend/src/lib/scenarios.ts`; `frontend/src/lib/backendAdapter.ts` maps them to API issue IDs.

| API ID | Negotiation issues (API IDs) | Constraint |
| --- | --- | --- |
| `vendor` | `price`, `delivery`, `warranty`, `payment` | None |
| `job` | `salary`, `bonus`, `start`, `remote` | None |
| `budget` | `eng`, `mkt`, `ops`, `timeline` | Operations is derived so `eng + mkt + ops = 50` INR lakh |

API requests use these canonical IDs. UI labels and internal `Terms` field names can differ; the adapter handles the conversion. Each backend config must contain the complete issue set for its selected scenario. The schema allows two to five parties; the built-in default scenarios currently provide their own party sets.

For exact ranges, steps, defaults, and party targets, read the scenario builder and corresponding frontend template. This page intentionally avoids duplicating numeric values that are likely to change.
