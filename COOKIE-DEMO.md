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
