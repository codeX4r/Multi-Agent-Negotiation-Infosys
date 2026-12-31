# Export implementation notes

This is the source map for the current export feature, maintained alongside [Export and reporting](EXPORT_AND_REPORTING.md). It replaces the former dated implementation checklist and historical test totals.

| Source | Responsibility |
| --- | --- |
| `frontend/src/features/outcome/OutcomeScreen.tsx` | Export menu, option selection, progress, error display |
| `frontend/src/lib/export/exportTypes.ts` | Shared export model and options |
| `frontend/src/lib/export/exportJson.ts` | Export-model assembly and JSON download |
| `frontend/src/lib/export/exportCsv.ts` | CSV serialization and downloads |
| `frontend/src/lib/export/exportPdf.ts` | PDF generation with jsPDF and AutoTable |

Update the export model and its format writers together when adding or changing exported fields. Keep exports client-side and derive them from active session data. Replay does not currently expose report export actions; exports are available from the Outcome screen.
