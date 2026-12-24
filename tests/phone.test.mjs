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
let url='https://example.com/voice/trial'
async function call(text=''){const res=await route(new Request(url,{method:'POST',body:new URLSearchParams({SpeechResult:text})}),env);let x=await res.text();url=x.match(/action="([^"]+)"/)?.[1]||x.match(/POST">([^<]+)/)?.[1]||url;return x}
const admin=async(body,ok=true)=>route(new Request('https://example.com/counter',{headers:ok?{'oai-authenticated-user-id':'test','oai-authenticated-user-email':'x',origin:'https://example.com','content-type':'application/json'}:{},method:body?'POST':'GET',body:JSON.stringify(body)}),env)
assert.match(await call(),/Iverson/);assert.match(await call('snickerdoodles'),/how many/);assert.match(await call('two'),/Redirect/);assert.equal((await admin(undefined,false)).status,404)
let [r]=await (await admin()).json();assert.equal(r.requestedQuantity,2);assert.equal((await admin({...r,type:'CONFIRMED'},false)).status,404);await admin({...r,type:'CONFIRMED'});assert.match(await call(),/team has enough/)
assert.match(await call('thanks, what time do you close'),/close/);assert.match(await call('no thanks'),/Hangup/);url='https://example.com/voice/trial';await call();await call('two peanut butter cookies');db.exec('UPDATE checks SET expires=0');assert.match(await call(),/couldn’t reach/);console.log('calls and isolation tests passed')

const startUrl='https://example.com/voice/trial'
url=startUrl
await call()
assert.match(await call('7 snickerdoodles'),/Redirect/)
const seven=url
url=startUrl
await call()
assert.match(await call('14 snickerdoodles'),/Redirect/)
const fourteen=url
const shared=(await (await admin()).json()).find(card=>card.flavor==='Snickerdoodles')
assert.equal(shared.requestedQuantity,14)
assert.equal((await admin({...shared,type:'LESS_THAN'})).status,200)
url=fourteen
assert.match(await call(),/not enough/)
url=seven
assert.match(await call(),/Redirect/)
const followup=(await (await admin()).json()).find(card=>card.flavor==='Snickerdoodles')
assert.equal(followup.requestedQuantity,7)
assert.equal((await admin({...followup,type:'GREATER_THAN'})).status,200)
assert.match(await call(),/team has enough/)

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
assert.match(spoken,/Snickerdoodles: 17 left/)
assert.match(spoken,/Chocolate Chip: 9 left/)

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
const sdk=(step,params)=>route(new Request(step,{method:'POST',body:new URLSearchParams({CallSid:'test-session',AccountSid:'AC'+suffix,...params})}),browserEnv)
const greeting=await (await sdk(startUrl,{CookieTicket:ticket})).text()
assert.match(greeting,/Iverson Cookies/)
assert.equal((await sdk(startUrl,{CookieTicket:ticket})).status,404)
const next=greeting.match(/action="([^"]+)"/)[1]
assert.equal((await sdk(next,{CallSid:'wrong'})).status,404)
assert.match(await (await sdk(next,{SpeechResult:example})).text(),/28/)
mock.timers.reset();