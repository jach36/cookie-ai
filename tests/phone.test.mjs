import {route} from '../worker/phone.mjs'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import assert from 'node:assert'
import { mock } from 'node:test';

mock.timers.enable({
  apis: ['Date'],
  now: Date.parse('2026-12-22T14:00:00-05:00')
});

const db=new DatabaseSync(':memory:');for(const file of fs.readdirSync('./drizzle').filter(f=>f.endsWith('.sql')).sort()) db.exec(fs.readFileSync('./drizzle/'+file,'utf8'))
const env={DB:{batch:statements=>statements.map(s=>s.run()),prepare:q=>({bind:(...v)=>({first:()=>db.prepare(q).get(...v),all:()=>({results:db.prepare(q).all(...v)}),run:()=>({meta:db.prepare(q).run(...v)})})})},OWNER_EMAIL:'x',VOICE_PATH:'trial'}
import { getExpectedTwilioSignature } from "twilio/lib/webhooks/webhooks.js"
Object.assign(env,{PUBLIC_BASE_URL:'https://example.com',TWILIO_AUTH_TOKEN:'dummy',VOICE_ENGINE:'gather'})
let url='https://example.com/voice/trial'
let caller='first'
mock.method(globalThis, 'fetch', async (url, options) => {
  assert.match(String(url), /ollama/)
  const params = JSON.parse(options.body)
  return Response.json({response: params.format ? '["CHECK_INVENTORY"]' : "I'm doing well, thanks for asking!"})
})
function signed(url,params,config=env){
 const signature=getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,url,params)
 return route(new Request(url,{method:'POST',headers:{'X-Twilio-Signature':signature},body:new URLSearchParams(params)}),config)
}
async function call(text=''){
 const res=await signed(url,{CallSid:caller,SpeechResult:text})
 const x=await res.text()
 url=x.match(/action="([^"]+)"/)?.[1]||x.match(/POST">([^<]+)/)?.[1]||url
 return x
}
const admin=async(body,ok=true)=>route(new Request('https://example.com/counter',{headers:ok?{'oai-authenticated-user-id':'test','oai-authenticated-user-email':'x',origin:'https://example.com','content-type':'application/json'}:{},method:body?'POST':'GET',body:JSON.stringify(body)}),env)
assert.match(await call(),/hints="[^"]*Snickerdoodles[^"]*Chocolate Chip[^"]*"[^>]*>.*Iverson/);assert.match(await call('Do you have any sugar cookies?'),/how many/);assert.match(await call('2 please'),/Redirect/);assert.equal((await admin(undefined,false)).status,404)
let [r]=await (await admin()).json();assert.equal(r.requestedQuantity,2);assert.equal((await admin({...r,type:'CONFIRMED'},false)).status,404);await admin({...r,type:'CONFIRMED'});assert.match(await call(),/enough/i)
assert.match(await call('What time do you close?'),/open till 8 tonight/);assert.match(await call('no thanks'),/Hangup/);url='https://example.com/voice/trial';await call();await call('Do you have 2 peanut butter cookies?');db.exec('UPDATE checks SET expires=0');assert.match(await call(),/expired/);console.log('calls and isolation tests passed')

const startUrl='https://example.com/voice/trial'
const trialConfig = {
  ...env, LOCAL_DEMO: "true", ALLOW_UNSIGNED_TRIAL_CALLS: "true",
  TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32)
}
const trialPost = (endpoint, config = {}, fields = {}, headers = {}) => route(new Request(endpoint, {
  method: "POST", headers,
  body: new URLSearchParams({AccountSid: trialConfig.TWILIO_ACCOUNT_SID, CallSid: "CA" + "b".repeat(32), ...fields})
}), {...trialConfig, ...config})
for (const config of [
  {LOCAL_DEMO:"false"}, {ALLOW_UNSIGNED_TRIAL_CALLS:"false"},
  {ALLOW_UNSIGNED_TRIAL_CALLS:undefined}, {VOICE_ENGINE:"conversationrelay"}, {VOICE_ENGINE:undefined}
]) assert.equal((await trialPost(startUrl, config)).status, 403)
for (const fields of [{AccountSid:"wrong"}, {CallSid:""}, {CookieTicket:"trial"}]) {
  assert.equal((await trialPost(startUrl, {}, fields)).status, 403)
}
assert.equal((await trialPost(startUrl+"?step=ai-test")).status, 403)
assert.equal((await trialPost(startUrl, {}, {}, {"X-Twilio-Signature":"invalid"})).status, 403)
const demoGreeting = await (await trialPost(startUrl)).text()
assert.match(demoGreeting, /<Gather[^>]*><Say[^>]*>Hi, this is the great cookie[.] (?:Today's hours are [^<]+[.] )?You can ask me anything! Do you have a custom order[?]<\/Say>/)
const demoAction = demoGreeting.match(/action="([^"]+)"/)[1]
assert.equal((await trialPost(demoAction, {ALLOW_UNSIGNED_TRIAL_CALLS:"false"})).status, 403)
assert.match(await (await trialPost(demoAction, {}, {SpeechResult:"How many cookies come in a 20 dollar bag?"})).text(), /28/)
const linkGreeting = await (await trialPost(startUrl)).text()
const linkStart = linkGreeting.match(/action="([^"]+)"/)[1]
const hold = await (await trialPost(linkStart, {}, {SpeechResult:"Do you have 14 double fudge cookies?"})).text()
const poll = hold.match(/POST">([^<]+)/)[1]
const card = (await (await admin()).json()).find(c=>c.flavor==="Double Fudge")
assert.equal((await admin({...card,type:"EXACT",quantity:20})).status,200)
const offer = await (await trialPost(poll)).text()
assert.match(offer,/text the website link/)
const consent = offer.match(/action="([^"]+)"/)[1]
assert.match(await (await trialPost(consent,{}, {SpeechResult:"yes please"})).text(), /no text was sent/)
const startResize = (await (await trialPost(startUrl)).text()).match(/action="([^"]+)"/)[1]
const waitFor12 = await (await trialPost(startResize, {}, {SpeechResult:"Do you have 12 butter crunch cookies?"})).text()
const confirmButter = async () => {
  const card = (await (await admin()).json()).find(c=>c.flavor==="Butter Crunch")
  assert.equal((await admin({...card,type:"EXACT",quantity:35})).status,200)
}
await confirmButter()
const resize = await (await trialPost(waitFor12.match(/POST">([^<]+)/)[1])).text()
assert.match(resize,/text the website link/)
assert.doesNotMatch(resize,/payment link|check for 14/)
const clockConfig = { ...trialConfig, SIMULATION_TIME: "2026-12-20T14:00:00-05:00" }
const hoursFields = {SpeechResult:"What time do you close?"}
const clockStep = async () => (await (await trialPost(startUrl)).text()).match(/action="([^"]+)"/)[1]
assert.match(await (await trialPost(await clockStep(), clockConfig, hoursFields)).text(), /open till 6 tonight/)
assert.match(await (await trialPost(await clockStep(), {SIMULATION_TIME:"bad"}, hoursFields)).text(), /open till 8 tonight/)
assert.match(await (await signed(await clockStep(), {CallSid:"CA"+"b".repeat(32), ...hoursFields}, {...clockConfig, ALLOW_UNSIGNED_TRIAL_CALLS:"false"})).text(), /open till 8 tonight/)
const unsigned = new Request(startUrl, {method:'POST', body:new URLSearchParams({CallSid:'fake'})})
assert.equal((await route(unsigned,env)).status,403)
const relay = await signed(startUrl,{CallSid:'relay'},{...env,VOICE_ENGINE:'conversationrelay'})
assert.match(await relay.text(), /ConversationRelay url="wss:\/\/example.com\/voice\/relay\/"/)

url=startUrl
await call()
assert.match(await call('Do you have 7 snickerdoodles?'),/Redirect/)
const seven=url
caller="second"
assert.match(await call(),/expired/)
url=startUrl
await call()
assert.match(await call('Do you have 14 snickerdoodles?'),/Redirect/)
const fourteen=url
const shared=(await (await admin()).json()).find(card=>card.flavor==='Snickerdoodles')
assert.equal(shared.requestedQuantity,14)
assert.equal((await admin({...shared,type:'LESS_THAN'})).status,200)
url=fourteen
assert.match(await call(),/aren.t enough/)
caller="first"
url=seven
assert.match(await call(),/Redirect/)
const followup=(await (await admin()).json()).find(card=>card.flavor==='Snickerdoodles')
assert.equal(followup.requestedQuantity,7)
assert.equal((await admin({...followup,type:'GREATER_THAN'})).status,200)
assert.match(await call(),/enough/i)

url=startUrl
await call()
assert.match(await call('Hey Cookie, how are you doing today?'), /thanks for asking/)
assert.match(await call('How many Snickerdoodles and choco are there?'), /how many of each/)
assert.match(await call('just checking'), /Redirect/)
const counts=await (await admin()).json()
for (const [flavor, quantity] of [['Snickerdoodles',17],['Chocolate Chip',9]]) {
  const card=counts.find(c=>c.flavor===flavor)
  assert.equal(card.needsExactCount,true)
  assert.equal((await admin({...card,type:'EXACT',quantity})).status,200)
}
const spoken=await call()
assert.match(spoken,/17 Snickerdoodles/)
assert.match(spoken,/9 Chocolate Chip/)

import { jwtVerify } from 'jose'
const browserEnv={...env,LOCAL_DEMO:'true'}
const local='http://127.0.0.1:5173'
const practice=(body,origin=local)=>route(new Request(local+'/practice',{
 method:'POST',headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'test','oai-authenticated-user-email':'x'},
 body:JSON.stringify(body)
}),browserEnv)
assert.equal((await practice({op:'token'})).status,404)
assert.equal((await practice({op:'status'},'https://example.com')).status,404)
const example='How many cookies come in a 20 dollar bag?'
const trial=await (await practice({text:example})).json()
assert.match(trial.reply,/28/)
assert.equal((await practice({op:'end',session:trial.session})).status,200)
const suffix='a'.repeat(32)
Object.assign(browserEnv,{ENABLE_VOICE_SDK:'true',TWILIO_ACCOUNT_SID:'AC'+suffix,TWILIO_TWIML_APP_SID:'AP'+suffix,TWILIO_API_KEY_SID:'SK'+suffix,TWILIO_API_KEY_SECRET:suffix})
const {token,ticket}=await (await practice({op:'token'})).json()
const {payload}=await jwtVerify(token,new TextEncoder().encode(suffix))
assert.equal(payload.grants.voice.outgoing.application_sid,'AP'+suffix)
const sdk=(step,params)=>signed(step,{CallSid:'test-session',AccountSid:'AC'+suffix,...params},browserEnv)
const greeting=await (await sdk(startUrl,{CookieTicket:ticket})).text()
assert.match(greeting,/Do you have a custom order/)
assert.equal((await sdk(startUrl,{CookieTicket:ticket})).status,404)
const next=greeting.match(/action="([^"]+)"/)[1]
assert.equal((await sdk(next,{CallSid:'wrong'})).status,404)
assert.match(await (await sdk(next,{SpeechResult:example})).text(),/28/)
// A slow model must yield a redirect, then deliver its reply without rerunning the turn.
url=startUrl
await call()
const slowUrl=url
const params={CallSid:caller,SpeechResult:"So how are you doing this afternoon?"}
const background=[]
const req=new Request(slowUrl,{
  method:"POST",
  headers:{"X-Twilio-Signature":getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,slowUrl,params)},
  body:new URLSearchParams(params)
})
mock.method(globalThis,"fetch",async () => {
  await new Promise(resolve => setTimeout(resolve,2400))
  return Response.json({response:"I'm doing great, thanks for asking!"})
})
const held=await (await route(req,env,{waitUntil:task=>background.push(task)})).text()
assert.match(held,/<Redirect/)
url=held.match(/POST">([^<]+)/)[1]
await Promise.all(background)
assert.match(await call(),/doing great/)
assert.match(await call('goodbye'),/Hangup/)
mock.restoreAll()

// Replay the misheard request through signed Gather steps and serialized state.
caller="speech-recovery";
url=startUrl;
await call();
assert.match(await call("Are you guys open today?"),/open till 8 tonight/i);
assert.match(await call("I'd like to check if there are any stickers."),/Did you mean Snickerdoodles/i);
assert.match(await call("no, I want to see if there are any snicker doodles"),/how many Snickerdoodles/i);
assert.match(await call("I want to I want some snicker doodles"),/how many Snickerdoodles/i);
mock.timers.reset();
