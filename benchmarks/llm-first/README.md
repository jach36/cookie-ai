# Cookie voice agent comparison

This branch adds a read-only LLM-first agent and leaves the live hotline on the current architecture. Both engines ran in Node with the same Cloudflare Workers AI Llama 3.3 70B model, business clock (December 22, 2026 at 2 PM Eastern), router, tool executor and response functions. The experimental agent sends the latest utterance, session memory and ordered draft to the model first. It validates the resulting structured calls against an allowlist before execution. The baseline uses the structured production agent from ca847e9, including shortcuts. The new agent is an experiment for understanding and draft handling. It has no payment, messaging or live call controls.

## Measured results

| Measure | Current | LLM-first |
|---|---:|---:|
| Original prompt tasks and arguments correct | 92/100 | 87/100 |
| Original prompt intent labels correct | 93/100 | 87/100 |
| Original prompt median / p95 ms | 516 / 1406 | 1344 / 2086 |
| Two-turn dialogues with both turns correct | 84/100 | 76/100 |
| Second turns correct | 89/100 | 84/100 |
| All dialogue turns correct | 182/200 | 171/200 |
| Dialogue turns with correct intent labels | 190/200 | 174/200 |
| Dialogue turns marked unavailable | 0 | 9 |
| Dialogue median / p95 ms per turn | 435 / 1106 | 1180 / 3198 |
| Dialogue model requests | 141 | 216 |
| Dialogue input / output tokens | 122706 / 1411 | 82048 / 7678 |

Across the dialogues, 65 passed both engines, 19 passed only the current engine, 11 passed only LLM-first and 5 failed both.

## Design and limitations

- The original 100 cases are the existing blind-100 questions. Twenty supply prior tasks. In the additional 100 dialogues those 20 use a real opening utterance instead, and the other 80 get scripted follow-ups. Each agent receives the same caller messages and retains its own actual replies. The two suites overlap and are not independent holdouts.
- The same order-insensitive task comparison checks intent, canonical flavor, quantity, dollar amount and day. Hours shortcuts are mapped to the corresponding hours intent. Extra or missing tasks fail. Unavailable results count as misses. Only task fields are scored, so naturalness, pricing correctness, FAQ output, auxiliary controls, actual reservations and answer safety need separate review. The evaluator never passes scoring labels to a model.
- No production D1, retrieval examples, Square catalog, real-time stock, staff actions, Twilio calls, texts, payment or live transfers. An inventory task can pass without a staff confirmation. Replays use the wording from the two test calls, stopping before the SMS request. Those are diagnostic examples, not scored cases.
- The planner uses an eight-second timeout to accommodate structured arguments. The baseline classifier keeps its existing 2.5-second deadline. The experiment's unavailable status includes rejected plans and generation failures. The saved data cannot distinguish every cause. Latency includes local processing and model network calls, excludes telephony and speech, and varies with load. Prompt pairs alternate order. Dialogue runs have three concurrent workers. The suites overlapped. Each case ran once per engine per suite.
- In the replays both agents handled the first quantity after a question about hours, but only LLM-first retained the flavor on the repeated quantity and read back the corrected two-item order. In prompt 82 LLM-first incorrectly implied a manager would be connected. No transfer occurred. Keep the current agent live. Test a narrowly scoped draft planner and ensure that social replies cannot promise operational actions before any rollout.

## Inspect results offline

From the repository root run

```powershell
node scripts/compare-summary.mjs benchmarks/llm-first/prompts.jsonl benchmarks/llm-first/dialogues.jsonl
Get-Content benchmarks/llm-first/replays.jsonl | ConvertFrom-Json | ForEach-Object { $_.engine; $_.turns.reply }
node --test tests/llm-first.test.mjs
```

## Rerun with fresh model requests

Use a Cloudflare account with Workers AI enabled. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the process environment using an AI-authorized token. These requests consume Cloudflare usage. Use a new empty output directory for each run. Reusing a file resumes completed engine/case pairs.

```powershell
New-Item -ItemType Directory -Force outputs
node scripts/compare-agents.mjs outputs/prompts.jsonl 100
node scripts/compare-agents.mjs outputs/dialogues.jsonl 100 --dialogues
node scripts/compare-agents.mjs outputs/replays.jsonl --replays
node scripts/compare-summary.mjs outputs/prompts.jsonl outputs/dialogues.jsonl
```
