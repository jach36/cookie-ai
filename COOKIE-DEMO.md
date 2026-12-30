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

- Intent examples contain one high-confidence standalone request and intent per eligible call. /api/conversations/examples returns up to 500 recent examples for offline training.
- Regression cases contain clear failures. /api/conversations/export includes them alongside staff-labeled bad calls. Staff can supply the expected response. Missing expected responses are not ground truth.
- Needs review includes ambiguous, incomplete, sensitive, contradictory or failed classifications. A confidence below 0.90 requires review.
- Skipped covers empty calls and exchanges without a useful task. Staff decisions take priority over automatic routing.

The reviewer sends transcript text to the configured provider with common phone numbers, URLs and emails masked. This is best-effort redaction. Names and other personal information may remain. The original transcript and regression export remain sensitive. Review and sanitize data before external use. No audio, caller metadata or call ID is sent to the reviewer. The existing 90-day cleanup applies. A stopped Worker can leave a saved call without an AI review. There is no automatic retry, model fine-tuning or live prompt update.

## Automatic intent retrieval

Apply D1 migration 0006_intent_examples.sql after 0005 before deploying this branch. The same Workers AI binding used by Cookie supplies embeddings with @cf/baai/bge-small-en-v1.5. No Vectorize instance or separate manual approval step is required. POST_CALL_REVIEW=false stops both automatic review and retrieval. This setting does not disable transcript capture.

Each new completed voice review can index one eligible high-confidence request. The index stores a normalized vector, label, conversation key, model and time. It excludes actions such as transfers and reservations. The source conversation remains in D1 under its existing retention rules. Deleting it cascades to the example. The training page shows the indexing outcome. No historical calls are backfilled.

When a turn needs the AI classifier, Cookie searches up to 200 recent eligible examples using cosine similarity. Only the best matching intent label is supplied to the classifier. Other callers' words and past answers are never placed in the prompt. Scores below 0.82, competing labels within 0.04, lookup errors and timeouts fall back to normal classification. These are initial thresholds, not accuracy guarantees. Fast-path, handbook and context matches avoid the lookup. Marking a call bad excludes its example on the next lookup.

Embedding requests add AI usage for eligible calls and ambiguous turns. Enable for customer traffic only after addressing disclosure and consent. The protections for sensitive text are best effort. Treat vectors and original transcripts as private.

## Conversation memory v2

The structured voice agent keeps a per-call history and tracks open work, completed requests, pending questions, order channel, offers and arrival context. The classifier, clarification prompts and model-generated small talk receive the current call's prior exchanges. Rule-based fast paths still avoid a model request. Ordinary calls retain their full dialogue. For long calls, the oldest exchanges drop out after approximately 16,000 characters and up to 32 recently completed tasks remain available. This is separate from post-call transcript storage and retrieval.

To test locally run `node --test tests/conversation-memory.test.mjs tests/humanlike-structure.test.mjs`. On a test call ask how many cookies come in a $20 bag, follow up with "What about $25?", then say "Okay. Thank you. Goodbye." Expected quantities are 28 and 35 regular cookies. A separate test is to ask about sugar cookies, ask about closing time when Cookie requests a quantity, then say "Seven please." Cookie should retain Snickerdoodles as the requested flavor.

## Live staff counter

Set the Cookie Worker runtime variable `LIVE_COUNTER_ENABLED` to `false` to pause new stock checks. Use `true` or remove the variable to resume. Locally, use the same key in `.dev.vars`. The default is on.

While paused, the staff screen shows "Live counter paused" and continues polling so it can resume automatically. Counter submissions are blocked and Cookie skips saved counts and employee checks. Other requests, including prices, hours and direct checkout, still work. Existing requests may time out, so pause between calls when possible. This switch does not clear inventory or disable the phone line.

### Google Voice forwarding

Set `GOOGLE_VOICE_NUMBER` in the Worker runtime to the full forwarding number in E.164 format (for example, `+12025550123`). ConversationRelay waits five seconds before answering when Twilio sends that exact `ForwardedFrom` value. Direct calls and calls missing forwarding metadata answer immediately. Remove the variable to disable the delay.
