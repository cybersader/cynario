# Sample scenarios

Ready-to-import `.cynario` files for development + manual testing of the import
flow (the import popup, the safety gate, and — once wired — the marketplace
detail screen).

| File | What it exercises |
| ---- | ----------------- |
| `sample-phishing-demo.cynario` | A plain 5-node branching scenario ("The Suspicious Email") — the basic import + play path. |
| `sample-phishing-logic.cynario` | A 6-node logic-aware scenario ("Phishing Triage") — variables, guarded paths, and outcome rules, to test the runtime end-to-end. |

**How to use:** in the app, open the import flow and drop one of these in (or
paste its contents). Each is a real `.cynario` export (`{ cynario, exported,
scenario }` wrapper), generated from the built-in sample scenarios in
`src/lib/sampleScenario.ts`.

Regenerate them from the canonical source whenever the sample scenarios change.
