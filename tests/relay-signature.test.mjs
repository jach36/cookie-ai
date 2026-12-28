import test from "node:test";
import assert from "node:assert/strict";
import { getExpectedTwilioSignature } from "twilio/lib/webhooks/webhooks.js";
import { validateTwilioRequest } from "../worker/voice/signature.mjs";

const env = { PUBLIC_BASE_URL:"https://shop.example", TWILIO_AUTH_TOKEN:"test-only" };
function check(signedUrl, path="/voice/relay/", upgrade="websocket") {
  const signature = getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, signedUrl, {});
  const req = new Request("http://localhost:5173"+path, {headers:{Upgrade:upgrade,"X-Twilio-Signature":signature}});
  return validateTwilioRequest(req,env);
}
test("Relay accepts the published WSS URL and HTTPS handshake",async()=>{
  assert.equal(await check("wss://shop.example/voice/relay/"),true);
  assert.equal(await check("https://shop.example/voice/relay/"),true);
});
test("Relay signatures remain bound to the configured host, path, upgrade and query",async()=>{
  assert.equal(await check("wss://other.example/voice/relay/"),false);
  assert.equal(await check("wss://shop.example/voice/other/"),false);
  assert.equal(await check("wss://shop.example/voice/relay/","/voice/relay/?test=1"),false);
  assert.equal(await check("wss://shop.example/voice/relay/","/voice/relay/","other"),false);
  assert.equal(await check("wss://shop.example/voice/other/","/voice/other/"),false);
});
