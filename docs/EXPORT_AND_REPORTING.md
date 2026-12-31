# Export and reporting

Exports are created client-side from the active browser session on the Outcome screen. `frontend/src/lib/export/` builds a shared export model and serializes it as JSON, CSV, or PDF; `OutcomeScreen.tsx` presents format selection and handles loading/error states.

The model contains scenario metadata, configured issues and agents, outcome/final terms, transcript and offer history, analytics when available, and token totals when present. Exported values reflect the active in-memory result and may differ by execution path: backend simulations can include backend analytics and token use, while local custom runs use frontend analytics.

The CSV formatter emits multiple tables/files for the distinct negotiation data. PDF generation uses `jspdf` and `jspdf-autotable`. Export functions and model shape are defined in `frontend/src/lib/export/exportJson.ts`, `exportCsv.ts`, `exportPdf.ts`, and `exportTypes.ts`.

Replay has no report export control. Use the Outcome export menu to download JSON, CSV, or PDF reports. Replay navigation controls review transcript data only.
