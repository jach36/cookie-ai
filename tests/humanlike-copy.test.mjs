import test from "node:test";
import assert from "node:assert/strict";
import { getCallGreeting } from "../worker/voice/messages.mjs";
import {
  generateConversationResponse,
  formatMenuAnswer,
  joinResponses,
  MENU_CHUNK,
} from "../worker/ai/conversation/response.mjs";
import { MENU } from "../worker/business/menu.mjs";
import { ASSIST, nextAssist } from "../worker/ai/conversation/recovery.mjs";
import { selectSmallTalkResponse } from "../worker/ai/conversation/small-talk.mjs";
import {
  getBoundaryResponse,
  BOUNDARY_STATES,
} from "../worker/ai/conversation/boundaries.mjs";
import { validateReply } from "../worker/ai/conversation/generate-reply.mjs";
import { formatCatalogAnswer } from "../worker/square/catalog.mjs";
import {
  handoffNoAnswer,
  handoffSayVoice,
} from "../worker/voice/handoff.mjs";
import { prepareTurn } from "../worker/ai/native/interpret.mjs";
import handbook from "../worker/business/knowledge.json" with { type: "json" };

test("greeting asks about custom orders, and a first-turn hi is not greeted twice", () => {
  assert.match(getCallGreeting(new Date("2026-12-22T14:00:00-05:00")), /Today\x27s hours are 10 AM to 8 PM/);
  assert.match(getCallGreeting(new Date("2026-12-27T14:00:00-05:00")), /noon to 6 PM/);
  assert.match(getCallGreeting(new Date("2026-12-31T14:00:00-05:00")), /10 AM to 6 PM/);
  assert.match(getCallGreeting(new Date("2026-12-25T14:00:00-05:00")), /holiday hours/);
  assert.match(getCallGreeting(), /Do you have a custom order\?/);
  const fresh = { history: [] };
  assert.equal(selectSmallTalkResponse("GREETING", fresh),
    "Hey! What are you looking for?");
  const later = { history: [{ customer: "hi", assistant: "hi" }] };
  assert.match(selectSmallTalkResponse("GREETING", later), /^(Hi|Hey)/);
});

test("menu leads with the classics and gives the full list on request", () => {
  assert.equal(formatMenuAnswer(MENU), MENU_CHUNK);
  assert.match(MENU_CHUNK, /classics/);
  assert.doesNotMatch(MENU_CHUNK, /Macadamia/);
  const full = formatMenuAnswer(MENU, { full: true });
  for (const flavor of MENU) assert.ok(full.includes(flavor), flavor);

  const conversation = { history: [] };
  const reply = generateConversationResponse(
    { results: [{ type: "GET_MENU", success: true, data: MENU }] },
    [],
    conversation
  );
  assert.equal(reply, MENU_CHUNK);
  assert.equal(conversation.awaitingFullMenu, true);
  const followUp = prepareTurn("yes please", conversation);
  assert.match(followUp.response, /Macadamia White Chocolate/);
  assert.equal(conversation.awaitingFullMenu, undefined);
});

test("recovery and clarification lines rotate instead of repeating", () => {
  const conversation = {};
  const lines = [nextAssist(conversation), nextAssist(conversation),
    nextAssist(conversation)];
  assert.equal(lines[0], ASSIST);
  assert.equal(new Set(lines).size, 3);

  const ask = () => generateConversationResponse(
    { results: [], clarifications: [{ type: "ASK_FLAVOR" }] },
    [],
    conversation
  );
  assert.notEqual(ask(), ask());

  const quantity = generateConversationResponse(
    { results: [], clarifications: [
      { type: "ASK_QUANTITY", flavor: "Chocolate Chip" }] },
    [],
    {}
  );
  assert.match(quantity, /how many Chocolate Chip cookies/);
  const snickerdoodles = generateConversationResponse(
    { results: [], clarifications: [
      { type: "ASK_QUANTITY", flavor: "Snickerdoodles" }] },
    [],
    {}
  );
  assert.match(snickerdoodles, /how many Snickerdoodles were/);
});

test("boundary warning and we/our validation match the bakery voice", () => {
  assert.equal(
    getBoundaryResponse(BOUNDARY_STATES.WARNING),
    "I'm mostly good for cookie questions — anything I can check " +
      "for you before we wrap up?"
  );
  assert.equal(validateReply("We are glad you called.", "CASUAL"), true);
  assert.equal(validateReply("Our snickerdoodles are popular.", "CASUAL"), true);
  assert.equal(validateReply("We have seven in stock.", "CASUAL"), false);
});

test("catalog prices read as a sentence with exact prices", () => {
  const item = (name, variations) => ({
    name,
    variations: variations.map(([label, cents]) => ({
      name: label, priceCents: cents, currency: "USD",
    })),
  });
  assert.equal(
    formatCatalogAnswer(item("Party Platter",
      [["60 cookies", 3500], ["120 cookies", 6500]])),
    "The party platter's $35 for 60 cookies, or $65 for 120."
  );
  assert.equal(
    formatCatalogAnswer(item("Brownies", [["Box", 1800]])),
    "The brownies are $18 for the box."
  );
  // Many options: starting price + website, not every plan read aloud.
  assert.equal(
    formatCatalogAnswer(item("Monthly Cookie Box",
      [["3 months", 4800], ["6 months", 9600], ["12 months", 19200]])),
    "The monthly cookie box starts at $48 for 3 months. " +
      "The other options are on the website."
  );
  // A named size gets only that size's price.
  assert.equal(
    formatCatalogAnswer(item("Party Platter",
      [["60 cookies", 3500], ["120 cookies", 6500]]),
      { message: "How much is the 60 cookie platter?" }),
    "The party platter's $35 for 60 cookies."
  );
});

test("no-answer line uses today's closing time and Cookie's voice", () => {
  assert.equal(
    handoffNoAnswer(new Date("2026-12-28T14:00:00-05:00")),
    "Sorry, nobody picked up. We're open till eight tonight — " +
      "try us again in a bit."
  );
  assert.match(
    handoffNoAnswer(new Date("2026-12-27T13:00:00-05:00")),
    /open till six tonight/);
  assert.match(
    handoffNoAnswer(new Date("2026-12-28T20:00:00-05:00")),
    /closed for today/);

  assert.equal(handoffSayVoice({}), "Polly.Matthew-Neural");
  assert.equal(
    handoffSayVoice({ VOICE_TTS_PROVIDER: "ElevenLabs", VOICE_ID: "abc" }),
    "Polly.Matthew-Neural");
  assert.equal(
    handoffSayVoice({ VOICE_TTS_PROVIDER: "Amazon", VOICE_ID: "Matthew-Neural" }),
    "Polly.Matthew-Neural");
  assert.equal(
    handoffSayVoice({ VOICE_TTS_PROVIDER: "Amazon", VOICE_ID: "Polly.Joanna-Neural" }),
    "Polly.Joanna-Neural");
  assert.equal(
    handoffSayVoice({ VOICE_TTS_PROVIDER: "Google", VOICE_ID: "en-US-Chirp3-HD-Charon" }),
    "Google.en-US-Chirp3-HD-Charon");
});

test("multi-intent answers get connectives", () => {
  assert.equal(
    joinResponses([
      "Yep, we're open till 8 tonight.",
      "Which flavor were you looking for?",
    ]),
    "Yep, we're open till 8 tonight. And which flavor were you looking for?"
  );
});

test("knowledge answers are first person and keep the facts", () => {
  const answer = id => handbook.facts.find(fact => fact.id === id).answer;
  assert.match(answer("location"), /^We're inside Iverson Mall/);
  assert.match(answer("location"), /3813 Branch Avenue, Temple Hills, Maryland 20748/);
  assert.match(answer("shipping"), /^Yep, we ship in the continental US/);
  assert.match(answer("shipping_detail"), /Alaska, Hawaii, Puerto Rico, P\.O\. boxes, or APO\/FPO/);
  assert.match(answer("fundraising_detail"), /^We help schools/);
  // Short first answers; the facts live in the detail answers.
  assert.doesNotMatch(answer("parties"), /\$|24 hours/);
  assert.match(answer("parties_price"), /\$35 for 60 cookies or \$65 for 120/);
  assert.match(answer("parties_notice"), /24 hours/);
  assert.match(answer("parties_shipping_price"), /\$50 for 60 cookies or \$80 for 120/);
  assert.doesNotMatch(answer("subscription"), /\$/);
  assert.match(answer("subscription_price"), /\$48 for three months, \$96 for six, or \$192 for twelve/);
  assert.match(answer("pickup"), /at least three hours ahead/);
  assert.doesNotMatch(answer("pickup"), /Branch Avenue|order number/);
  // Shared with SMS replies, so the number stays in text-readable form.
  assert.equal(answer("contact"), "The bakery number is 301-899-2711.");
});
