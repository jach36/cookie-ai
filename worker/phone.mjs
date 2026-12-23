import { ASSIST } from "./ai/conversation/recovery.mjs";
import { readCards, submitCard } from './inventory/requests/dashboard.mjs'
import { enqueueRequest, expireRequests, findRequest, cancelRequest } from './inventory/requests/repository.mjs'
import { validateFlavor } from './business/validation.mjs'
import {turn} from './dialog.mjs'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const say=s=>'<Say voice="Polly.Joanna">'+esc(s)+'</Say>'
const xml=s=>new Response('<Response>'+s+'</Response>',{headers:{'Content-Type':'text/xml','Cache-Control':'no-store'}})
const finish=s=>xml(say(s)+'<Hangup/>')
export async function route(req,env){
 const u=new URL(req.url),db=env.DB,now=Date.now()
 const sql=(q,...a)=>db.prepare(q).bind(...a)
 const clean=()=>sql('DELETE FROM checks WHERE expires<=?',now).run()
 const staff=env.OWNER_EMAIL&&req.headers.get('oai-authenticated-user-email')?.toLowerCase()===env.OWNER_EMAIL.toLowerCase()&&req.headers.has('oai-authenticated-user-id')
 const reject=()=>new Response('Unavailable',{status:404})
 if(u.pathname==='/practice')return staff?(await import('./browser-voice.mjs')).browserVoice(req,env):reject()
 if(u.pathname==='/counter'){
  if(!staff)return reject()
  if(req.method==='POST'){
   if(req.headers.get('origin')!==u.origin||req.headers.get('content-type')!=='application/json')return reject()
   const input=await req.json().catch(()=>null)
   const code=await submitCard(db,input,now)
   if(code!==200)return new Response(null,{status:code})
  } else if(req.method!=='GET')return reject()
  return Response.json(await readCards(db),{headers:{'Cache-Control':'no-store'}})
 }
 if(!env.VOICE_PATH||u.pathname!=='/voice/'+env.VOICE_PATH||req.method!=='POST')return reject()
 const data=new URLSearchParams(await req.text())
 const input=(data.get('SpeechResult')||'').slice(0,260)
 const key=u.searchParams.get('step')
 if(data.has('CookieTicket')||key?.startsWith('ai-'))return (await import('./browser-voice.mjs')).browserVoice(req,env,data)
 const id=crypto.randomUUID()
const baseUrl = env.PUBLIC_BASE_URL || u.origin
const action = baseUrl + u.pathname + '?step=' + id
 let hops=0
 const ask=async(text,state={})=>{
  if(hops>=9)return finish(text+' Thanks for calling Iverson Cookies.')
  await sql("INSERT INTO checks VALUES(?,?,?,'talk')",id,JSON.stringify({...state,hops,reply:text}),now+90000).run()
  return xml('<Gather input="speech" action="'+esc(action)+'" method="POST" speechTimeout="auto" timeout="7" language="en-US">'+say(text)+'</Gather>'+say('Thanks for calling. Goodbye!'))
 }
 const hold=(link,q,n)=>xml((n===0?say(q.items?'Let me check those flavors with the bakery. One moment, please.':'Let me check '+(q.dollars?'$'+q.dollars+' worth of ':q.qty===1?'on ':q.qty+' ')+q.flavor+' with the team. One moment, please.'):n===2?say('Thanks for waiting. I’m still checking.'): '')+'<Pause length="5"/><Redirect method="POST">'+esc(link)+'</Redirect>')
 if(!key){
  await clean()
  await expireRequests(db,now)
  return ask('Thanks for calling Iverson Cookies! I’m Cookie, the bakery’s virtual assistant. How can I help you today?')
 }
 const row=await sql('SELECT * FROM checks WHERE id=? AND expires>?',key,now).first()
 if(!row)return finish('Sorry, I couldn’t reach the counter. Nothing has been reserved. Please try again in a few minutes.')
 const prior=JSON.parse(row.payload)
 hops=(prior.hops||0)+1
 if(row.result==='wait'){
  const request=await findRequest(db,key,now)
  if(request?.status==='COMPLETED'){
   if(prior.question.items || prior.question.exact){
    const responses=request.items.map(({flavor,quantity})=>{
     const {status,confirmation}=request.response[flavor]
     if(status==='SOLD_OUT')return flavor+' sold out.'
     if(confirmation.exactQuantity!=null)return flavor+': '+confirmation.exactQuantity+' left.'
     return status==='SUFFICIENT'?'There are enough '+flavor+' for '+quantity+'.':'There are not enough '+flavor+' for '+quantity+'.'
    })
    await sql('DELETE FROM checks WHERE id=?',key).run()
    return ask('I just checked. '+responses.join(' ')+turn('hours').warning+' Nothing’s reserved. Anything else I can help with?',{})
   }
   const answer=Object.values(request.response)[0]
   row.result=({SUFFICIENT:'yes',INSUFFICIENT:'short',SOLD_OUT:'no'})[answer.status]
  }else if(request && request.status!=='PENDING'){
   return finish('I couldn’t confirm the count in time. Please try again later.')
  }
 }
 if(row.result==='wait'){
  if(prior.polls>=6){await cancelRequest(db,key,now);await sql('DELETE FROM checks WHERE id=?',key).run();return finish('Sorry, I couldn’t reach the counter. Please try again later.')}
  await sql("UPDATE checks SET payload=? WHERE id=? AND result='wait'",JSON.stringify({...prior,polls:prior.polls+1}),key).run()
  return hold(
    baseUrl + u.pathname + u.search,
    prior.question,
    prior.polls + 1
    )
 }
 await sql('DELETE FROM checks WHERE id=?',key).run()
 if(row.result!=='talk'){
  const note=turn('hours').warning
  const f=prior.question.flavor
  const words={yes:'the team has enough '+f+' right now.',short:'I checked and there are not enough '+f+' for that amount.',no:'I checked and the '+f+' are sold out.',few:'there are only a few '+f+' left.',batch:'the team is baking more '+f+'. I don’t have a time for the next batch yet.'}
  const answer='For this practice check, '+words[row.result]+(/arrive soon/.test(note)?note:'')+' Nothing’s reserved.'
  return hops>=8?finish(answer+' Thanks for calling!'):ask(answer+' Anything else I can help with?',{last:prior.question})
 }
 if(!input||/^(?:(?:okay|ok|great|perfect|no|nope|that.s all|that.s it|goodbye|bye|hang up|thank you|thanks|no thanks|have a good day)[,.! ]*)+$/i.test(input.trim()))return finish('Thanks for calling Iverson Cookies. Have a great day!')
 if(hops>=9)return finish('Thanks for calling Iverson Cookies. Please call back for another check.')
 const result=turn(input,prior,true)
 if(result.question){
  const items=(result.question.items||[result.question]).map(q=>({
   flavor:validateFlavor(q.flavor.replace(/ cookies\b/i,'')),
   quantity:q.qty,needsExactCount:result.question.exact
  }))
  if(items.some(i=>!i.flavor))return ask(ASSIST,{})
  const expiresAt=now+32000
  await enqueueRequest(db,{id,callId:data.get('CallSid')||id,items,now,expiresAt})
  await sql("INSERT INTO checks VALUES(?,?,?,'wait')",id,JSON.stringify({question:result.question,hops,polls:0}),expiresAt).run()
  return hold(action,result.question,0)
 }
 if(/payment|prepay|card information/i.test(result.reply))return finish(result.reply)
 return ask(result.reply||ASSIST,result)
}
