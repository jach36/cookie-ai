import test from "node:test";
import assert from "node:assert/strict";
import { createRelayResponse } from "../worker/voice/twiml.mjs";

const number = "+12025550123";
const env = { PUBLIC_BASE_URL: "https://example.com", GOOGLE_VOICE_NUMBER: number };

test("Google Voice pickup pause is first and leaves the relay unchanged", async () => {
  const direct = await createRelayResponse(env).text();
  const forwarded = await createRelayResponse(env, number).text();
  assert.match(direct, /<Response>\s*<Connect/);
  assert.equal(forwarded, direct.replace("<Response>", '<Response>\n  <Pause length="5" />'));
});

test("other lines, missing metadata and missing configuration do not delay pickup", async () => {
  for (const [configured, forwarded] of [[number, "+13035550123"], [number, null], [undefined, number], [undefined, undefined], ["", ""]]) {
    const xml = await createRelayResponse({ ...env, GOOGLE_VOICE_NUMBER: configured }, forwarded).text();
    assert.doesNotMatch(xml, /<Pause/);
  }
});
