import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { normalizeCatalog } from "../worker/square/catalog.mjs";
import { parseOrderRequest, parseQuantity } from "../worker/square/checkout.mjs";
import { hoursRangeAnswer } from "../worker/business/hours.mjs";
import { callOptions } from "../worker/voice/pickup-link.mjs";
import { clearSmsConversations, handleSmsWebhook }
  from "../worker/voice/sms.mjs";

// Aaron's requirement: "12 snickerdoodles for pickup" -> confirm ->
// yes -> Square checkout link with that exact variation loaded,
// texted to the customer, who just pays. Plus full-range hours.

const NOW = new Date("2026-12-28T14:00:00-05:00"); // Monday 2 PM ET
const ENV = {
  PICKUP_MODE: "website",
  TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "token",
  TWILIO_SMS_FROM: "+13015550100",
  SQUARE_ACCESS_TOKEN: "sq-token", SQUARE_LOCATION_ID: "LOC1",
};
const FROM = "+13015550123";

const snapshot = { items: normalizeCatalog([
  { type: "ITEM", id: "ITEM-SNICK", present_at_all_locations: true,
    item_data: { name: "Snickerdoodles", variations: [
      { type: "ITEM_VARIATION", id: "VAR-SNICK-12",
        present_at_all_locations: true,
        item_variation_data: { name: "12 cookies",
          price_money: { amount: 1000, currency: "USD" } } },
      { type: "ITEM_VARIATION", id: "VAR-SNICK-24",
        present_at_all_locations: true,
        item_variation_data: { name: "24 cookies",
          price_money: { amount: 2000, currency: "USD" } } },
    ] } },
  { type: "ITEM", id: "ITEM-BROWNIE", present_at_all_locations: true,
    item_data: { name: "Brownies", variations: [
      { type: "ITEM_VARIATION", id: "VAR-BROWNIE-12",
        present_at_all_locations: true,
        item_variation_data: { name: "12 brownies",
          price_money: { amount: 1200, currency: "USD" } } },
      { type: "ITEM_VARIATION", id: "VAR-BROWNIE-GIFT",
        present_at_all_locations: true,
        item_variation_data: { name: "12 brownies gift box",
          price_money: { amount: 1600, currency: "USD" } } },
    ] } },
], "LOC1") };

function fakeDb() {
  const row = {
    json: JSON.stringify(snapshot), item_count: 2,
    synced_at: NOW.getTime(), source: "test",
  };
  return { prepare: () => ({
    first: async () => row,
    bind: () => ({ first: async () => row, run: async () => {} }),
  }) };
}

function mockFetch(t, { squareOk = true, squareStatus, twilioStatus } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const entry = { url: String(url), options };
    calls.push(entry);
    if (entry.url.includes("connect.squareup.com")) {
      if (squareStatus) return { ok: false, status: squareStatus,
        json: async () => ({}) };
      if (!squareOk) return { ok: false, status: 500, json: async () => ({}) };
      return Response.json({
        payment_link: { url: "https://square.link/u/test123" },
      });
    }
    if (twilioStatus) return { ok: false, status: twilioStatus,
      json: async () => ({}) };
    return Response.json({ sid: "SMtest" });
  });
  return calls;
}

const ask = (message, conversation) => runStructuredAgent(message, {
  conversation, db: fakeDb(), now: NOW, baseUrl: "http://127.0.0.1:1",
  callOptions: callOptions(ENV, true, FROM),
});

test("hours: full range today, named day, closed-for-today", async () => {
  const conversation = createConversation();
  assert.equal((await ask("What are your hours?", conversation)).response,
    "We're open 10 AM to 8 PM today.");
  assert.equal((await ask("What are your Saturday hours?", conversation)).response,
    "We're open 10 AM to 8 PM Saturday.");
  assert.equal((await ask("What are your Sunday hours?", conversation)).response,
    "We're open 12 PM to 6 PM Sunday.");
  // After closing: closed + today's range + next opening.
  assert.equal(
    hoursRangeAnswer("today", new Date("2026-12-28T20:00:00-05:00")),
    "We're closed for today — we were open 10 AM to 8 PM. " +
    "We open tomorrow at 10 AM.");
  // "How late" still gets the short closing answer, not the range.
  assert.match((await ask("Yo how late yall open till?", conversation)).response,
    /open till 8 tonight/);
});

test("parse: quantity words, dozen, exact variation", () => {
  assert.equal(parseQuantity("twelve snickerdoodles"), 12);
  assert.equal(parseQuantity("a dozen snickerdoodles"), 12);
  assert.equal(parseQuantity("two dozen snickerdoodles"), 24);
  const parsed = parseOrderRequest(snapshot, "12 snickerdoodles for pickup");
  assert.equal(parsed.kind, "ready");
  assert.equal(parsed.variation.id, "VAR-SNICK-12");
  assert.equal(parsed.lineQuantity, 1);
  assert.equal(parsed.summary, "12 Snickerdoodles for pickup, $10");
  // 48 = two 24-packs.
  const big = parseOrderRequest(snapshot, "48 snickerdoodles for pickup");
  assert.equal(big.variation.id, "VAR-SNICK-24");
  assert.equal(big.lineQuantity, 2);
});

test("order flow: confirm, yes creates payment link and texts it", async t => {
  const calls = mockFetch(t);
  const conversation = createConversation();
  conversation.callId = "CA-test-1";

  assert.equal(
    (await ask("I want 12 snickerdoodles for pickup", conversation)).response,
    "12 Snickerdoodles for pickup, $10. I can text you a checkout link so you can pay now and reserve your order. Want me to send it?");
  assert.equal(calls.length, 0); // nothing created before consent

  const yes = await ask("Yes", conversation);
  assert.match(yes.response, /texted you the checkout link/);
  assert.match(yes.response, /ready for pickup today after 5 PM/);

  const square = calls.filter(c => c.url.includes("squareup.com"));
  assert.equal(square.length, 1);
  assert.match(square[0].url, /\/v2\/online-checkout\/payment-links$/);
  assert.equal(square[0].options.headers.Authorization, "Bearer sq-token");
  const body = JSON.parse(square[0].options.body);
  assert.equal(body.order.location_id, "LOC1");
  assert.deepEqual(body.order.line_items,
    [{ catalog_object_id: "VAR-SNICK-12", quantity: "1" }]);
  assert.equal(body.order.pricing_options.auto_apply_taxes, true);
  assert.equal(body.order.fulfillments[0].type, "PICKUP");
  assert.equal(
    body.order.fulfillments[0].pickup_details.schedule_type, "ASAP");
  assert.equal(
    body.order.fulfillments[0].pickup_details.prep_time_duration, "PT3H");
  assert.match(body.idempotency_key, /CA-test-1.*VAR-SNICK-12/);

  // Workers fetch rejects redirect:"error" without a compat flag;
  // "manual" + the !ok checks treat any 3xx as failure instead.
  for (const call of calls) assert.equal(call.options.redirect, "manual");

  const sms = calls.filter(c => c.url.includes("api.twilio.com"));
  assert.equal(sms.length, 1);
  const text = sms[0].options.body.get("Body");
  assert.match(text, /12 Snickerdoodles for pickup, \$10/);
  assert.match(text, /https:\/\/square\.link\/u\/test123/);
  assert.match(text, /Ready for pickup today after 5 PM/);
  assert.match(text, /STOP/);

  // Duplicate yes: no second link, no second text.
  assert.match((await ask("Yes", conversation)).response, /Already sent/);
  assert.equal(calls.length, 2);
});

test("ambiguous variation asks one short question", async t => {
  const calls = mockFetch(t);
  const conversation = createConversation();
  const reply = (await ask("12 brownies for pickup", conversation)).response;
  assert.match(reply, /did you mean 12 brownies for \$12, or 12 brownies gift box for \$16\?/);
  assert.equal(
    (await ask("the gift box", conversation)).response,
    "12 Brownies for pickup, $16. I can text you a checkout link so you can pay now and reserve your order. Want me to send it?");
  await ask("Yes", conversation);
  const body = JSON.parse(
    calls.find(c => c.url.includes("squareup.com")).options.body);
  assert.equal(body.order.line_items[0].catalog_object_id, "VAR-BROWNIE-GIFT");
});

test("no match and shipping fall back to website link, never invent", async t => {
  const calls = mockFetch(t);
  const conversation = createConversation();
  const reply = (await ask("12 unicorn cookies for pickup", conversation)).response;
  assert.match(reply, /couldn't find that on the menu/);
  assert.match(reply, /Want me to text you the pickup link\?/);
  assert.equal(calls.filter(c => c.url.includes("squareup.com")).length, 0);

  const ship = createConversation();
  const shipReply =
    (await ask("12 snickerdoodles for shipping", ship)).response;
  assert.match(shipReply, /order on the website so shipping calculates right/);
  assert.match(shipReply, /Want me to text you the shipping link\?/);
  await ask("Yes", ship);
  assert.equal(calls.filter(c => c.url.includes("squareup.com")).length, 0);
  const sms = calls.filter(c => c.url.includes("api.twilio.com"));
  assert.match(sms.at(-1).options.body.get("Body"), /mode=ship/);
});

test("Square failure texts website fallback and says so", async t => {
  const calls = mockFetch(t, { squareOk: false });
  const conversation = createConversation();
  await ask("12 snickerdoodles for pickup", conversation);
  const yes = await ask("Yes", conversation);
  assert.match(yes.response, /couldn't make that checkout link/);
  assert.match(yes.response, /texted you the pickup website instead/);
  const sms = calls.filter(c => c.url.includes("api.twilio.com"));
  assert.equal(sms.length, 1);
  assert.match(sms[0].options.body.get("Body"), /mode=pickup/);
});

test("302 from Square or Twilio is failure, never followed", async t => {
  // Square 302 (redirect:"manual"): fallback website text, said so.
  const calls = mockFetch(t, { squareStatus: 302 });
  const conversation = createConversation();
  await ask("12 snickerdoodles for pickup", conversation);
  const yes = await ask("Yes", conversation);
  assert.match(yes.response, /couldn't make that checkout link/);
  assert.match(yes.response, /texted you the pickup website instead/);
  for (const call of calls) assert.equal(call.options.redirect, "manual");
  const sms = calls.filter(c => c.url.includes("api.twilio.com"));
  assert.equal(sms.length, 1);
  assert.match(sms[0].options.body.get("Body"), /mode=pickup/);
  assert.doesNotMatch(sms[0].options.body.get("Body"), /square\.link/);
});

test("302 from Twilio on website link gives honest failure", async t => {
  const calls = mockFetch(t, { twilioStatus: 302 });
  const conversation = createConversation();
  assert.match(
    (await ask("Can you text me the website link?", conversation)).response,
    /text the website link/);
  const yes = await ask("Yes", conversation);
  assert.match(yes.response, /couldn't confirm the text went through/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.redirect, "manual");
});

test("need channel / need quantity ask once, then confirm", async t => {
  mockFetch(t);
  const conversation = createConversation();
  assert.equal(
    (await ask("I want 12 snickerdoodles", conversation)).response,
    "Pickup or shipping?");
  assert.equal((await ask("Pickup", conversation)).response,
    "12 Snickerdoodles for pickup, $10. I can text you a checkout link so you can pay now and reserve your order. Want me to send it?");

  const other = createConversation();
  assert.match(
    (await ask("I want snickerdoodles for pickup", other)).response,
    /How many Snickerdoodles/);
  assert.equal((await ask("12", other)).response,
    "12 Snickerdoodles for pickup, $10. I can text you a checkout link so you can pay now and reserve your order. Want me to send it?");
});

test("SMS: order text, then yes texts the checkout link", async t => {
  t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-28T14:00:00-05:00")});
  clearSmsConversations();
  const calls = mockFetch(t);
  const send = async (body) => {
    const request = new Request("https://example.com/sms/secret", {
      method: "POST",
      body: new URLSearchParams({
        From: FROM, Body: body, AccountSid: ENV.TWILIO_ACCOUNT_SID,
      }),
    });
    const response = await handleSmsWebhook(request, ENV, fakeDb(), {
      validate: async () => true, capture: () => {},
    });
    return response.text();
  };

  assert.match(await send("What are your hours?"),
    /open 10 AM to 8 PM today\./);
  assert.match(await send("12 snickerdoodles for pickup"),
    /12 Snickerdoodles for pickup, \$10\. I can text you a checkout link so you can pay now and reserve your order. Want me to send it\?/);
  // "yes" answers the pending offer, not the A2P opt-in.
  const yes = await send("yes");
  assert.match(yes, /texted you the checkout link/);
  assert.doesNotMatch(yes, /opted in/);
  assert.equal(calls.filter(c => c.url.includes("squareup.com")).length, 1);
  const sms = calls.filter(c => c.url.includes("api.twilio.com"));
  assert.match(sms.at(-1).options.body.get("Body"),
    /https:\/\/square\.link\/u\/test123/);
  clearSmsConversations();
});
import { buildConfirmedReply } from "../worker/voice/inventory-listener.mjs";
import { answerOffer } from "../worker/voice/pickup-link.mjs";

function confirmed(items, time, options, sufficient = true) {
  const conversation = {...createConversation(),callId:"call-test",pendingCart:items};
  const request = {callId:conversation.callId,status:"COMPLETED",items,
    response:Object.fromEntries(items.map(({flavor})=>[flavor,{status:sufficient?"SUFFICIENT":"INSUFFICIENT"}]))};
  const reply = buildConfirmedReply(request,conversation,time,options);
  return {conversation,reply};
}

test("Dec 28 call: confirmed 14 chocolate chip, request link, opt in, exact $10 pickup", async t=>{
  const calls=mockFetch(t);
  const options=callOptions(ENV,true,FROM);
  const time=new Date("2026-12-28T17:26:49-05:00");
  const {conversation,reply}=confirmed([{flavor:"Chocolate Chip",quantity:14}],time,options);
  assert.match(reply,/tomorrow/);
  assert.match(reply,/I can text you a checkout link so you can pay and reserve your cookies\. Want me to send it\?/);
  assert.match(reply,/14 Chocolate Chip.*\$10.*checkout/i);
  assert.match((await ask("Can you send the link?",conversation)).response,/checkout/i);
  assert.equal(calls.length,0);
  await ask("Yes.",conversation);
  assert.equal(calls.length,2);
  const {order}=JSON.parse(calls[0].options.body);
  assert.deepEqual(order.line_items,[{name:"14 Chocolate Chip cookies",quantity:"1",base_price_money:{amount:1000,currency:"USD"}}]);
  assert.equal(order.fulfillments[0].type,"PICKUP");
  assert.equal(order.taxes[0].percentage,"6");
  const sms=calls[1].options.body.get("Body");
  assert.match(sms,/14 Chocolate Chip.*square\.link/);
  assert.doesNotMatch(sms,/iversoncookies\.com/);
  await ask("Yes.",conversation);
  assert.equal(calls.length,2);
});

test("mixed cart never sends on negation, correction or insufficient inventory",async t=>{
  const calls=mockFetch(t);
  const opts=callOptions(ENV,true,FROM);
  const items=[{flavor:"Chocolate Chip",quantity:14},{flavor:"Snickerdoodles",quantity:7}];
  for(const phrase of ["don't text me","actually only seven","no thanks"]){
    const {conversation,reply}=confirmed(items,NOW,opts);
    assert.match(reply,/14 Chocolate Chip.*7 Snickerdoodles.*\$15/);
    await answerOffer(conversation,phrase,opts);
    await answerOffer(conversation,"yes",opts);
  }
  assert.equal(confirmed(items,NOW,opts,false).conversation.offer,undefined);
  assert.equal(calls.length,0);
  const {conversation}=confirmed(items,NOW,opts);
  await answerOffer(conversation,"yes",opts);
  assert.deepEqual(JSON.parse(calls[0].options.body).order.line_items.map(i=>i.base_price_money.amount),[1000,500]);
});

test("a shipping box marked Regular is never multiplied by a cookie count",()=>{
  const box={items:[{name:"Chocolate Chip Cookies",id:"chip",description:"contains 21 cookies",variations:[{id:"box",name:"Regular",priceCents:1600}]}]};
  assert.notEqual(parseOrderRequest(box,"14 chocolate chip cookies for pickup").kind,"ready");
});

test("Dec 28: a spoken flavor correction wins over the menu question",async()=>{
  const conversation=createConversation();
  conversation.awaitingFullMenu=true;
  conversation.lastResponse="Want the full list, or is there a flavor you're after?";
  assert.match((await ask("Snakeredoodle.",conversation)).response,/did you mean Snickerdoodles/i);
  assert.match((await ask("Yes. That's correct.",conversation)).response,/how many Snickerdoodles/i);
});

test("failed checkout does not claim delivery or send a homepage",async t=>{
  const calls=mockFetch(t,{squareOk:false});
  const options=callOptions(ENV,true,FROM);
  const {conversation}=confirmed([{flavor:"Chocolate Chip",quantity:14}],NOW,options);
  assert.match((await answerOffer(conversation,"yes",options)).response,/nothing was reserved/i);
  assert.equal(conversation.lastCheckout,undefined);
  assert.equal(calls.length,1);
});

test("only a complete, exactly priced and unexpired cart can be sent",async t=>{
  const calls=mockFetch(t);
  const opts=callOptions(ENV,true,FROM);
  for(const item of [{flavor:"Chocolate Chip",quantity:12},{flavor:"Chocolate Chip with Pecan",quantity:14}]){
    assert.notEqual(confirmed([item],NOW,opts).conversation.offer?.kind,"checkout");
  }
  const {conversation}=confirmed([{flavor:"Chocolate Chip",quantity:14}],NOW,opts);
  conversation.offer.expires=0;
  assert.match((await answerOffer(conversation,"yes",opts)).response,/expired/);
  assert.equal(calls.length,0);
});

test("a direct pickup request with the shipping snapshot uses the regular pack price",async t=>{
  const calls=mockFetch(t);
  const conversation=createConversation();
  const options=callOptions(ENV,true,FROM);
  const items=[{id:"chip",name:"Chocolate Chip Cookies",variations:[{id:"box",name:"Regular",priceCents:1600}]}];
  const db={prepare:()=>({first:async()=>({json:JSON.stringify({items}),synced_at:NOW.getTime()})})};
  const result=await runStructuredAgent("14 Chocolate Chip cookies for pickup",{conversation,db,now:NOW,callOptions:options});
  assert.match(result.response,/14 Chocolate Chip cookies.*\$10 plus tax/);
  assert.equal(calls.length,0);
});

test("staff confirmation offers an editable cart without repeating the order",async()=>{
  const options=callOptions({...ENV,PICKUP_MODE:"cart",DB:{}},true,FROM);
  const {conversation,reply}=confirmed([{flavor:"Chocolate Chip",quantity:14}],new Date("2026-12-28T14:00:00-05:00"),options);
  const question="I can text you a link to pay for pickup and reserve your cookies. Want me to send it?";
  assert.equal(reply,"I just checked with the bakery. There are enough Chocolate Chip cookies for 14. "+question);
  assert.equal(conversation.offer.question,question);
  assert.equal(conversation.offer.order.totalCents,1000);
  assert.match((await answerOffer(conversation,"No",options)).response,/won't text/);
});
