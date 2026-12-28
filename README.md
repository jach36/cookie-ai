## Getting Started

### Prerequisites

- Node.js 24 or newer
- npm
- Git

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/jach36/cookie-ai.git
   ```

2. Navigate to the project directory:

   ```bash
   cd cookie-ai
   ```

3. Install all dependencies, including development dependencies:

   ```bash
   npm ci --include=dev
   ```

4. Run the automated tests:

   ```bash
   npm test
   ```

5. Build the application:

   ```bash
   npm run build
   ```

> **Note:** The `node_modules` directory is intentionally excluded from version control. You must install dependencies after cloning the repository.
## Practice with Cookie

Open http://127.0.0.1:5173 with Docker Compose running and expand **Practice with Cookie** below the counter. Type a question or choose **Dictate**, review the transcript and press **Send**. **Read replies aloud** uses browser speech synthesis. Browser speech features may use an external provider. Use sample data only.

Practice works with no Twilio credentials, consumes no Twilio minutes and uses the same local inventory and pending checks as the demo counter. Avoid testing during real customer calls. Try "How many cookies come in a 20 dollar bag?" for a quick rules test or "What time do you close today?" for Ollama. Reset starts a new session. Sessions expire after five idle minutes.

## Optional billed Voice JavaScript SDK test

Leave the settings below unset for free practice. The SDK button is only available to the local demo owner. A Twilio browser call uses billable voice and Gather speech services. The normal inbound phone flow stays separate.

1. Use an outgoing TwiML App with its Voice request URL set to the existing public Cookie voice webhook, method POST. It must reach the same worker and D1 instance as the local counter. Keep the counter and /practice private.
2. In the ignored .dev.vars file, set TWILIO_ACCOUNT_SID (AC...), TWILIO_API_KEY_SID (SK...), TWILIO_API_KEY_SECRET, TWILIO_TWIML_APP_SID (AP...) and ENABLE_VOICE_SDK=true. Use an API key secret, never put it in browser code or commit it. Restart the cookie-ai service.
3. Select **Twilio test call · billed** and confirm only when ready to spend credits. The server issues a short-lived outbound access token and a one-use session ticket. Use **Hang up** to end the call. Disable ENABLE_VOICE_SDK and restart to disable new calls.

The SDK test uses Gather and Say with Cookie's agent. Long local inference times can cause webhook timeouts. This is a development tool, not an always-on phone deployment.

## Intent detection checks

Run `docker compose exec -T cookie-ai node worker/ai/accuracy.mjs` with Ollama running.
This exercises detection only, without Twilio or employee requests. It scores 50 synthetic
utterances by the full ordered intent list, including repeated flavors. The fields count
requires correct labels and the specified extracted values on a subset. False transfers
and inference failures are reported separately. Timing covers classification, excluding
speech and reply generation. The case set is for regression testing and was used to
tune routing. Check new caller phrasing separately before changing models.

Run `node --test tests/intent.test.mjs` to test routing without Ollama.

## Local native tool calling and Phase 3 conversation handling

**Practice with Cookie** starts with **Native Ollama tools** enabled locally.
Try “Y’all got any choco left?”, “just a couple”, then “actually make that seven”.
Cookie tracks the current flavors and counts per session. Short menu references
and quantity changes can skip model inference. Other phrasing goes to the local
model with menu hints and recent conversation. Slang recognition depends on the
transcript and model. Unclear speech defaults to “How can I assist you today?”.
An explicit stock request can still prompt for a missing flavor or quantity.

Switching engines resets the session. The native model runs only in local practice.
Inbound calls use the shared recovery question and their existing call flow. Use sample data only. Local practice
can submit requests to the real local demo counter during business hours.

For a read-only demo without the counter, run:

```powershell
docker compose exec -T cookie-ai node worker/ai/try-native.mjs "When do you close today and how many cookies come in a 20 dollar bag?"
```

This uses Qwen 2.5 3B via Ollama /api/chat. Each argument is a new customer turn
in the same conversation. The script prints tool names, elapsed time and replies.
The browser shows the tool names after a completed turn. No separate model is required.

- The native engine bypasses intent classification. Ollama receives up to six recent
  exchanges and the current tool definitions.
- getBusinessHours (today), getPricing, getMenu, checkInventory and explainPrepayment
  use the existing business functions. The server validates names, arguments, counts
  and budgets. Unsupported dates and specialty pricing stay unconfirmed.
- requestEmployeeConfirmation is offered only after an unresolved lookup with
  a quantity, database and call ID. It takes no arguments. The server supplies
  pending items and returns the wait message after one successful write.
- The loop allows three model rounds, ten attempted calls and a shared 32-second
  inference timeout. The server preserves verified facts when a draft changes them.
  Free-form small talk is model generated and can still be wrong. No model has
  access to payment, reservation or call transfer operations.
- Run npm test for offline tests. The native suite uses simulated tool responses
  and the repository suite exercises the employee queue with in-memory SQLite.
