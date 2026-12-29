# Cookie hybrid replay

Frozen inputs at 9162580, agents at d7869fa. Offline experiment with live Workers AI inference using @cf/meta/llama-3.3-70b-instruct-fp8-fast. No changes to live routing. The hybrid tries model planning for complex references, edits, incomplete orders, multiple products and some closings. It stages memory on a copy and retries through the existing flow if the plan fails validation.

| Agent | Complete /100 | Exact turns /210 | Follow-ups /110 | Mean ms | Median ms | p95 ms | Model calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | 51 | 159 | 60 | 399 | 411 | 1101 | 131 |
| LLM-first | 68 | 171 | 79 | 1517 | 1186 | 3094 | 210 |
| Hybrid | 83 | 193 | 93 | 846 | 579 | 2234 | 162 |

Hybrid gained 32 complete conversations and lost none against current. Against LLM-first it gained 20 and lost 5. Its weakest group was recap (4/10). Four failed readbacks fell through to a generic flavor question after a rejected plan. Check draft continuity and recover from invalid plans before enabling live routing. Final UNAVAILABLE turns counted as misses (current 2, LLM-first 25, hybrid 0). The planner catches both decoding and inference errors. Logs cannot determine the exact cause of every rejection.

Each case starts with fresh memory at 2 PM Eastern on Dec 22, 2026. Five concurrent workers rotate agent order. Only caller text enters the agent. Labels stay in the harness. Exact task scores compare all intents and slots, ignoring task order and normalizing today and weekday prefixes. Recap requires a recap control, matching draft and spoken counts with flavors. Goodbye requires an end action. Every turn must pass for a conversation to count. Other replies are not graded for factual correctness or naturalness.

These synthetic cases were authored for the experiment, checked for normalized duplicates against the earlier dialogues and frozen before implementation. The implementer knew the categories. This is a single run, not an independent blind evaluation or a production estimate. No live D1, staff actions, phone audio, SMS or payments. Latency includes local REST network time and excludes speech processing.

Run `node scripts/score-hybrid.mjs` to rescore the saved data. Add `--misses` for individual errors. To repeat with billable inference, set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN and run `node scripts/compare-agents.mjs fresh.jsonl --hybrid`. The runner resumes existing files. Use a fresh filename per run.

## ConversationRelay opt-in

The table above describes the original offline run. The subsequent Relay integration reuses the structured executor for live actions and reads back saved requests directly. Its full benchmark has not been rerun.

Set RELAY_AGENT=hybrid in the Worker runtime or local .dev.vars with the existing VOICE_ENGINE=conversationrelay. Leave RELAY_AGENT unset or set it to structured to revert. Start a new call after applying the setting. The turn log includes route. Gather and SMS keep their existing agents.

For a smoke test, request two flavors, change the second count, ask for hours, then ask Cookie to read the order back. Confirm the corrected quantities and check that the readback creates no staff request or checkout. A readback describes the request only.
