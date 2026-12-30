# Cookie phone demo and live checkout

The official FAQ and pickup menu are the sources for online ordering. Edit
`worker/business/knowledge.json` to correct wording. Mall landmarks come from family notes.
In-store pricing and online catalogs are separate. Never use a shipping SKU for pickup.

## Exercise the demo
With LOCAL_DEMO=true, an unconfigured account simulates a website text.
For real website links set PICKUP_MODE=website with a verified webhook,
ALLOW_UNSIGNED_TRIAL_CALLS=false, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM.
A caller can request the link directly and confirm with yes. No Square setup is needed.
PICKUP_MODE=live selects the separate Square checkout flow. Set PICKUP_MODE=off
to disable it. Ask for a specific pack (for example 14 Double Fudge) during opening hours
with more than three hours remaining. Use a flavor without a recent cached count.
Confirm the full quantity on the employee dashboard. Say yes or no when asked about a text.
A demo never creates an order or sends SMS. A change of request cancels the offer.

## Production configuration
Keep secrets in Worker secrets or ignored .dev.vars. Restart after local changes.
Disable ALLOW_UNSIGNED_TRIAL_CALLS and remove SIMULATION_TIME. Disable LOCAL_DEMO in production.
Use a verified Twilio webhook. Set PICKUP_MODE=live only after verifying the store catalog,
pickup preparation and tax settings. Required values:

- SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID for the bakery account
- SQUARE_PICKUP_ITEMS as JSON, for example {"Snickerdoodles:21":"REPLACE_WITH_VARIATION_ID"}
- TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM for an authorized SMS sender
- Optional AGENT_PHONE_NUMBER in international format for Gather voice transfers. Use a staffed
  destination distinct from the inbound line. Trial calls and Relay do not dial this number.

Each mapped ID must be the exact Square catalog variation for one full pack of the named
flavor and count. Check price and tax in Square. Only complete, confirmed, regular packages
qualify. No mixed cached and unverified order, rounding, specialty substitutions, or card
collection by voice. One explicit yes authorizes one transactional text to the calling number.
The checkout is a Square pickup order with three hours of prep. After payment staff must
confirm timing and set aside cookies in Square. Cookie does not reconcile Square payments,
expire unpaid links or deduct stock. Review those workflows before public rollout.
The 90-second consent window is separate from link validity. Never use live tokens for tests.

## Tests
Run docker compose exec -T cookie-ai node --test tests/*.test.mjs inside the project.
Checkout tests mock both providers. Verify provider acceptance and fulfillment separately
before enabling live use. No public trial traffic should be trusted to send texts or dial.

## Voice AI providers

The production Vite build declares a Workers AI binding called `AI`. The structured
agent uses that binding automatically for classification, conversational replies
and clarification. Development without the binding uses Ollama. The standard
menu, prices, hours and staff inventory tools remain in application code.

| Runtime setting | Default | Purpose |
| --- | --- | --- |
| AI_PROVIDER | cloudflare when AI is bound, otherwise ollama | Select cloudflare or ollama explicitly |
| AI_MODEL | @cf/meta/llama-3.3-70b-instruct-fp8-fast or llama3.2:3b | Override with a compatible model for the provider |
| OLLAMA_BASE_URL | http://ollama:11434 | URL reachable from the application when using Ollama |

For Docker, set overrides in .dev.vars. For Workers, use runtime variables.
Clear AI_MODEL when switching providers unless you supply a matching model.
The Cloudflare adapter requires chat messages and JSON schema support.
No Cloudflare API token is needed by the application. The adapter sends the
current utterance and relevant recent conversation to Workers AI for model
turns. Inference can incur charges. An interrupted turn discards the result
but may still consume inference. No automatic cross-provider retries occur.

Deploy the production build to the existing Worker using the existing D1 build
variables. Check that AI and DB both appear under Bindings. Keep Twilio
credentials in Worker secrets. Verify a call using a paraphrased question
such as "Could my kid across the country get a box from you?".
Look for CLOUDFLARE in the detection log. FAST_PATH, HANDBOOK and CONTEXT
can answer without a model. UNAVAILABLE means classification failed.

## In-store pickup checkout

With PICKUP_MODE=website and live Square plus Twilio settings, a complete
regular-cookie pickup cart takes precedence over the general website link.
The caller must confirm before Cookie creates the Square link and texts it.
Shipping stays on the website. Unpriced or partial carts cannot become an
in-store checkout. A checkout link alone does not reserve inventory.

Before deploying, verify the Square account receives pickup orders. By default
Cookie uses SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID. If those belong to
shipping, set both SQUARE_PICKUP_ACCESS_TOKEN and SQUARE_PICKUP_LOCATION_ID
as Worker secrets for the separate pickup account. Verify the token can
create payment links and orders. Confirm the in-store price and the 6% sales
tax against the store's current settings. The in-store cart uses custom Square
line items, so it does not decrement catalog variation inventory.

The availability offer expires in three minutes. A Square payment URL has
its own lifetime. Pickup times are estimates based on regular business hours
and prompt payment. Confirm the pickup time with the shop for holidays.

## Editable website pickup carts

Deploy the iverson-cookies website with its /api/phone-cart endpoint first, then deploy this Worker with the existing D1 binding and verified Twilio SMS configuration. Set the Worker runtime variable `PICKUP_MODE=cart` to enable the feature. Leave the previous mode in place until both deployments are ready. Switch back to `website` to stop offering new editable carts.

After consent, Cookie stores the order in D1 for 24 hours and checks that the website can open it before requesting an SMS. The private link contains an opaque token. A failed preview offers a normal pickup menu link instead. Sending a link does not reserve inventory. The website handles payment and pickup scheduling. A changed order is checked against the website menu without a new staff count.

## Automatic post-call review

Voice calls are saved for manual review by default. Open /training?stage=review to label calls. Saving a call makes no AI requests unless POST_CALL_REVIEW=true is explicitly configured. Leave it unset to keep existing examples available during calls. Setting it to false also disables retrieval. No migration is required.

ConversationRelay runs review on session cleanup. Gather runs it on completed flows. To include early Gather hangups, configure Twilio's call status callback to POST to the existing signed voice webhook URL with ?completed=1 appended. That handler uses the last available Gather step, which expires after 90 seconds. No caller speech, simulated relay sessions and SMS do not trigger inference.

Open /training as staff. The selected caller turn is marked >>. The model's confidence is an estimate, not a measured accuracy rate.

- Training candidates contain one high-confidence standalone request and intent per eligible call. /api/conversations/examples returns up to 500 recent examples for offline training.
- Regression cases contain clear failures. /api/conversations/export includes them alongside staff-labeled bad calls. Staff can supply the expected response. Missing expected responses are not ground truth.
- Needs review includes ambiguous, incomplete, sensitive, contradictory or failed classifications. A confidence below 0.90 requires review.
- Skipped covers empty calls and exchanges without a useful task. Staff decisions take priority over automatic routing.

The reviewer sends transcript text to the configured provider with common phone numbers, URLs and emails masked. This is best-effort redaction. Names and other personal information may remain. The original transcript and regression export remain sensitive. Review and sanitize data before external use. No audio, caller metadata or call ID is sent to the reviewer. The existing 90-day cleanup applies. A stopped Worker can leave a saved call without an AI review. There is no automatic retry, model fine-tuning or live prompt update.

## Automatic intent retrieval

Apply D1 migration 0006_intent_examples.sql after 0005 before deploying this branch. The same Workers AI binding used by Cookie supplies embeddings with @cf/baai/bge-small-en-v1.5. No Vectorize instance is needed. Staff must explicitly approve each example. POST_CALL_REVIEW=false stops both automatic review and retrieval. This setting does not disable transcript capture.

On /training, select good, check the approval box and save to index one eligible high-confidence request. Marking good alone does not opt in. Previously auto-indexed calls require explicit approval again. The index stores a normalized vector, label, conversation key, model and time. It excludes actions such as transfers and reservations. The source conversation remains in D1 under its existing retention rules. Deleting it cascades to the example. The training page shows the indexing outcome. No historical calls are backfilled.

When a turn needs the AI classifier, Cookie searches up to 200 recent eligible examples using cosine similarity. Only the best matching intent label is supplied to the classifier. Other callers' words and past answers are never placed in the prompt. Scores below 0.82, competing labels within 0.04, lookup errors and timeouts fall back to normal classification. These are initial thresholds, not accuracy guarantees. The legacy fast path avoids lookup. Tool planning checks for an approved hint before inference. Marking a call bad excludes its example on the next lookup.

Embedding requests add AI usage for eligible calls and ambiguous turns. Enable for customer traffic only after addressing disclosure and consent. The protections for sensitive text are best effort. Treat vectors and original transcripts as private.

## Conversation memory v2

The structured voice agent keeps a per-call history and tracks open work, completed requests, pending questions, order channel, offers and arrival context. The classifier, clarification prompts and model-generated small talk receive the current call's prior exchanges. Rule-based fast paths still avoid a model request. Ordinary calls retain their full dialogue. For long calls, the oldest exchanges drop out after approximately 16,000 characters and up to 32 recently completed tasks remain available. This is separate from post-call transcript storage and retrieval.

To test locally run `node --test tests/conversation-memory.test.mjs tests/humanlike-structure.test.mjs`. On a test call ask how many cookies come in a $20 bag, follow up with "What about $25?", then say "Okay. Thank you. Goodbye." Expected quantities are 28 and 35 regular cookies. A separate test is to ask about sugar cookies, ask about closing time when Cookie requests a quantity, then say "Seven please." Cookie should retain Snickerdoodles as the requested flavor.

## Live staff counter

Set the Cookie Worker runtime variable `LIVE_COUNTER_ENABLED` to `false` to pause new stock checks. Use `true` or remove the variable to resume. Locally, use the same key in `.dev.vars`. The default is on.

While paused, the staff screen shows "Live counter paused" and continues polling so it can resume automatically. Counter submissions are blocked and Cookie skips saved counts and employee checks. Other requests, including prices, hours and direct checkout, still work. Existing requests may time out, so pause between calls when possible. This switch does not clear inventory or disable the phone line.

### Google Voice forwarding

Set `GOOGLE_VOICE_NUMBER` in the Worker runtime to the full forwarding number in E.164 format (for example, `+12025550123`). ConversationRelay waits five seconds before answering when Twilio sends that exact `ForwardedFrom` value. Direct calls and calls missing forwarding metadata answer immediately. Remove the variable to disable the delay.

## Tool receptionist and independent call reviews

These runtime settings are independent. Deploy to a test Worker first. Keep the original Worker configuration for rollback.

```dotenv
RELAY_AGENT=tools
LIVE_AI_PROVIDER=cloudflare
REVIEW_AI_PROVIDER=grok
POST_CALL_REVIEW=false
```

Use a Worker secret for XAI_API_KEY. Set REVIEW_AI_MODEL to an available xAI model supporting structured Responses output. Change POST_CALL_REVIEW to true only when you are ready to share masked transcripts with that provider and pay for inference. Never put credentials in Git or browser variables. Avoid external review if you cannot authorize disclosure. Redaction is incomplete. The review request uses store=false on the Responses API, which does not guarantee zero provider retention.

To move review to Workers AI, set REVIEW_AI_PROVIDER=cloudflare and remove REVIEW_AI_MODEL or select a Workers AI model. Both roles will then use the same AI binding and quota. Embeddings still use Workers AI regardless of the reviewer. No additional D1 migration is needed after 0006. To revert live behavior set RELAY_AGENT=hybrid. Disable automatic review and retrieval with POST_CALL_REVIEW=false.

For either LIVE_AI_ or REVIEW_AI_ use the following suffixes.

- PROVIDER supports cloudflare (AI binding), grok (XAI_API_KEY), ollama (OLLAMA_BASE_URL), openai (OPENAI_API_KEY) and gemini (GEMINI_API_KEY). The last two require models supporting the Responses and OpenAI-compatible chat formats respectively. Existing AI_PROVIDER and AI_MODEL are legacy defaults. If no provider is specified, the AI binding selects Cloudflare, otherwise Ollama.
- MODEL overrides the default. TEMPERATURE (0–2), TIMEOUT_MS (100–20000) and MAX_TOKENS (1–8192, capped by the task) are optional. Keep tool and review temperatures low.
- FALLBACK_PROVIDER and FALLBACK_MODEL are optional. A distinct backup reserves 35% of the request deadline. A failure may share the same input with the backup and consume additional credits. No fallback provider is enabled by default. Invalid tool arguments fall back to existing routing. Unreviewable calls stay in the manual queue.

### Call flow

The new mode uses validated JSON tool plans across Relay and Gather. Pending consent, checkout, known safety questions, readbacks and other existing deterministic handlers may answer first. The model selects operations. The application executes them and speaks verified facts. Menu browsing offers an SMS link if available. A specific product lookup uses the Square snapshot and handbook, never live stock. A missing item is unconfirmed. Keep Square catalog sync current. Stock checks, checkout, SMS consent, live counter rules and human transfer checks use existing handlers.

Review is separate from the live reply. On /training, inspect the highlighted turn, suggested reply, lesson and synthetic question. Suggestions are untrusted drafts. Only the approved question-to-intent mapping affects retrieval. The generated lesson and reply are never inserted into the system prompt. A bad call stays a regression example, with the staff expected response separate from AI proposals. To revoke an example, clear approval or mark bad and save. If indexing was unavailable, check the AI binding and save approval again.

### Validation

Run npm test for deterministic tests. With Ollama running, use `node scripts/benchmark-tools.mjs 5` for a small replay or omit 5 for 100 synthetic two-turn conversations. The default URL is http://localhost:11434. This compares exact task slots, tool use, fallback and p95 latency with hybrid. It does not score spoken quality. Remote HTTP providers require ALLOW_REMOTE_BENCHMARK=true and their credentials. The Node script cannot access a Workers AI binding. No customer transcript, D1 database or Twilio credentials are required.

The staff-only /api/conversations/metrics report compares good and bad verdicts against staff labels by provider and model, with abstentions shown separately. This is descriptive agreement on reviewed calls. Review a balanced sample of successes and failures, including unfamiliar products, interruptions and corrections, before trusting scores. Reserve separate held-out calls for final evaluation.

## Grok Bot routine and signed callbacks

This alternative to the direct xAI reviewer posts to a Cursor automation webhook. Configure the Worker runtime and local ignored .dev.vars separately. Set REVIEW_AI_PROVIDER=grok-bot, REVIEW_WEBHOOK_URL to the routine endpoint, and REVIEW_WEBHOOK_ENABLED=false. Save the raw sender key as REVIEW_WEBHOOK_SECRET without a Bearer prefix. The URL and key belong outside Git. No XAI_API_KEY is needed for this route.

With local credentials configured, run `node --env-file=.dev.vars scripts/test-review-webhook.mjs --send-sample` to send one fictional call. It bypasses both switches only for this fixed sample, consumes a routine run and never touches D1. Check Grok chat for a review of the graduation cake question.

After deploying the branch, set POST_CALL_REVIEW=true and REVIEW_WEBHOOK_ENABLED=true only when ready for external processing. Switch REVIEW_WEBHOOK_ENABLED back to false to stop routine delivery. The routine receives a random reference, outcome, truncation indicator and up to 100 turns or 12,000 characters. Redaction of phone numbers, emails and URLs is best effort. Names, spoken numbers and other identifying details can remain. The Worker does not send call IDs, timestamps, account data or audio.

Accepted means delivery only. Check Grok chat for results and /training?stage=review for the reference. Ask the routine to include conversationId in each chat report. The outbound sender does not retry. The standalone sample has no D1 mapping and cannot receive callbacks. A staff label can mark a failed call for regression, but chat reports alone do not create training candidates. Use the direct provider for structured in-app proposals and retrieval approval.

Apply migrations 0007 and 0008 before deployment. Set a fresh high-entropy REVIEW_CALLBACK_SECRET in the Worker and the bot vault independently of the outbound key. Set REVIEW_CALLBACK_ENABLED=true. Only POST /api/reviews needs machine access outside interactive sign-in. Keep staff pages protected. Send the bot REVIEW-CONTRACT.md. Enable REVIEW_SAMPLE_ENABLED=true temporarily and use /training/reviews to trigger a single fictional call with D1 correlation, while both customer delivery switches remain false. Disable the sample switch after testing. Inspect the response reference and confirm a pending row appears. A sent receipt alone does not establish completion. If delivery was missed, ask the bot to resend the identical review with fresh signature headers.

Approve the parent and individual items separately. Rejecting a parent retires it and permits the next numbered revision. Approved synthetic lessons are excluded from live retrieval. REVIEW_LESSONS_ENABLED=true in tools mode adds at most two approved guidance snippets selected by keyword overlap from the last 80 eligible lessons. No automatic prompt edits or embedding calls. Review any guidance before approval. Approved regression cases are available at /training/reviews?export=1 for manual evaluation. Scores are bot estimates. Call and review deletion is tied to the existing retention sweep.
