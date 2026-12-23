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
