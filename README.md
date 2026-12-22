# Cookie AI

A phone receptionist for a bakery where the best source of inventory information is the person behind the counter.

I built Cookie as a Christmas gift for my mom. She runs a cookie business and often works from home. When someone asks if there are any Snickerdoodles left, she may have to call the store herself. Cookie lets the caller ask the counter directly, without interrupting her.

## Try a stock check

Open [demo/index.html](demo/index.html) from a downloaded copy of this repository in a browser. No account, database, or phone number is needed. The standalone simulation runs both sides on one screen.

1. Under **Store hours & demo settings**, select **Simulate an open afternoon**.
2. Type “Any Snickerdoodles left?” and send it. Cookie asks how many before notifying staff.
3. Reply “Just two.” The counter should now show the request. A stock inquiry can be smaller than a retail package.
4. Select **Available** on the counter and listen to the reply. Try **Sold out** on a second call.

Voice input is optional. Browser speech recognition may send audio to an external service. Use sample data only.

## How the phone version works

| Component | Responsibility |
| --- | --- |
| [Phone handler](worker/phone.mjs) | Returns TwiML for speech collection, spoken replies, and bounded waits. |
| [Conversation logic](worker/dialog.mjs) | Interprets flavor, quantity, price, corrections, and hours in Eastern time using rules. |
| [Counter](app/Counter.tsx) | Shows pending questions to the signed-in owner and sends one-tap replies. |
| [Database](db/schema.ts) | Stores temporary conversation state and staff responses in Cloudflare D1. |

Twilio sends recognized speech to the Worker. Cookie answers routine questions directly. A stock check creates a time-limited request. While the caller waits, the React counter polls for requests. Twilio checks back for the response and reads the result to the caller. The phone demo allows practice checks outside store hours. The standalone simulator uses the store clock unless overridden.

## Run and test

Use Node.js 24 and npm. The tests use Node’s built-in SQLite and simulated webhook requests. They do not call Twilio or require credentials.

~~~sh
npm ci
npm test
npm run build
~~~

For a fresh local database, run the initial migration once after building.

~~~sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_shiny_dormammu.sql
npm start
~~~

The local server is for development. The full counter requires a trusted ChatGPT Sites sign-in boundary. Use the standalone demo to try the workflow without hosted authentication.

## Deploy your own practice line

1. Create a separate ChatGPT Sites project from the source. Register its own project ID in the hosting manifest and keep the D1 binding named **DB**. Apply the included [migration](drizzle/0000_shiny_dormammu.sql) through the hosting workflow.
2. Configure **OWNER_EMAIL** and **VOICE_PATH** as server secrets. Use the email of the authorized counter operator and a new, long, random URL-safe path segment. See [.env.example](.env.example) for the variable names.
3. Publish to a host that allows inbound Twilio POSTs while enforcing trusted identity headers for the counter. Sign in at the root URL with the owner account. Keep the counter visible and enable the chime.
4. In Twilio, configure a separate test number’s incoming voice webhook for HTTP POST to `https://YOUR-HOST/voice/YOUR-VOICE-PATH`. Call from a verified phone if using a trial.
5. Ask about hours, then try the two-cookie example. Allow a few seconds for the counter response.

## Scope and safeguards

This is a working practice line using Twilio Programmable Voice, Gather, Say, and a rule-based dialog. It does not place orders, take card details, transfer calls, or reserve inventory. Never enter payment information. The random webhook path is not Twilio signature verification. Add signature validation, rate limits, and a data-retention policy before handling real customer traffic. Do not expose the counter through a proxy that accepts user-supplied identity headers.

## Roadmap

- ConversationRelay and language-model integration for interruptions and less scripted exchanges.
- Human handoff for orders and prepayment.
- QR coupon redemption, opt-in SMS receipts, and verified balance inquiries.

The GitHub copy is separate from the deployed practice line. No live webhook addresses, customer records, or account credentials are included.
