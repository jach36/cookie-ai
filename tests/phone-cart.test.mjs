import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { callOptions, answerOffer, offerStoreCart } from "../worker/voice/pickup-link.mjs";
import { readPhoneCart } from "../worker/voice/phone-cart.mjs";

test("consent sends one editable cart, with no personal information or Square payment",async t=>{
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync("drizzle/0000_shiny_dormammu.sql","utf8"));
  const env={DB:{prepare:sql=>({bind:(...a)=>({run:()=>db.prepare(sql).run(...a),first:()=>db.prepare(sql).get(...a)})})},
    TWILIO_SMS_FROM:"+12025550100",TWILIO_ACCOUNT_SID:"fake",TWILIO_AUTH_TOKEN:"fake",PICKUP_MODE:"cart"};
  const options=callOptions(env,true,"+12025550123");
  const c={callId:"demo"};
  const items=[{flavor:"Chocolate Chip",quantity:14},{flavor:"Snickerdoodles",quantity:7}];
  let unavailable=false;
  const spy=t.mock.method(globalThis,"fetch",async url=>url.endsWith("/api/phone-cart")
    ? Response.json({items:unavailable ? [] : items})
    : Response.json({sid:"mock"}));
  assert.match(offerStoreCart(c,options,items,new Date()),/edit/i);
  await answerOffer(c,"No",options);
  assert.equal(db.prepare("select count(*) n from checks").get().n,0);
  offerStoreCart(c,options,items,new Date());
  await answerOffer(c,"yes",options);
  await answerOffer(c,"yes",options);
  assert.equal(spy.mock.callCount(),2);
  assert.equal(spy.mock.calls[0].arguments[1].redirect,"manual");
  const [url,init]=spy.mock.calls[1].arguments;
  assert.equal(new URL(url).hostname,"api.twilio.com");
  const link=new URL(init.body.get("Body").match(/https:\/\/\S+/)[0]);
  assert.equal(link.origin+link.pathname,"https://iversoncookies.com/order");
  const token=new URLSearchParams(link.hash.slice(1)).get("cart");
  const load=token=>readPhoneCart(new Request("https://cookie.test/phone-cart",{method:"POST",body:JSON.stringify({token})}),env.DB);
  const r=await load(token);
  assert.equal(r.status,200);
  const payload=await r.json();
  assert.deepEqual(payload.items,items);
  assert.doesNotMatch(JSON.stringify(payload),/1202555|demo|fake/);
  assert.equal((await load("invalid")).status,404);
  unavailable=true;
  offerStoreCart(c,options,items,new Date());
  assert.match((await answerOffer(c,"yes",options)).response,/pickup link/i);
  assert.equal(spy.mock.callCount(),3);
  assert.equal(spy.mock.calls[2].arguments[0],"https://iversoncookies.com/api/phone-cart");
  db.exec("UPDATE checks SET expires=0");
  assert.equal((await load(token)).status,404);
});
