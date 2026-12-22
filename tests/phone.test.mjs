import {route} from '../worker/phone.mjs'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import assert from 'node:assert'
const db=new DatabaseSync(':memory:');db.exec(fs.readFileSync('./drizzle/0000_shiny_dormammu.sql','utf8'))
const env={DB:{prepare:q=>({bind:(...v)=>({first:()=>db.prepare(q).get(...v),all:()=>({results:db.prepare(q).all(...v)}),run:()=>db.prepare(q).run(...v)})})},OWNER_EMAIL:'x',VOICE_PATH:'trial'}
let url='https://example.com/voice/trial'
async function call(text=''){const res=await route(new Request(url,{method:'POST',body:new URLSearchParams({SpeechResult:text})}),env);let x=await res.text();url=x.match(/action="([^"]+)"/)?.[1]||x.match(/POST">([^<]+)/)?.[1]||url;return x}
const admin=async(body,ok=true)=>route(new Request('https://example.com/counter',{headers:ok?{'oai-authenticated-user-id':'test','oai-authenticated-user-email':'x',origin:'https://example.com','content-type':'application/json'}:{},method:body?'POST':'GET',body:JSON.stringify(body)}),env)
assert.match(await call(),/Iverson/);assert.match(await call('snickerdoodles'),/how many/);assert.match(await call('two'),/Redirect/);assert.equal((await admin(undefined,false)).status,404)
let [r]=await (await admin()).json();assert.equal(r.qty,2);assert.equal((await admin({id:r.id,result:'yes'},false)).status,404);await admin({id:r.id,result:'yes'});assert.match(await call(),/team has enough/)
assert.match(await call('thanks, what time do you close'),/close/);assert.match(await call('no thanks'),/Hangup/);url='https://example.com/voice/trial';await call();await call('two peanut butter cookies');db.exec('UPDATE checks SET expires=0');assert.match(await call(),/couldn’t reach/);console.log('calls and isolation tests passed')
