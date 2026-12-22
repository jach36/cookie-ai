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
 if(u.pathname==='/counter'){
  if(!staff)return reject()
  if(req.method==='POST'){
   if(req.headers.get('origin')!==u.origin||req.headers.get('content-type')!=='application/json')return reject()
   const {id,result}=await req.json()
   if(!['yes','no','few','batch'].includes(result))return reject()
   await sql("UPDATE checks SET result=? WHERE id=? AND expires>? AND result='wait'",result,id,now).run()
  }
  const rows=await sql("SELECT id,payload,expires FROM checks WHERE result='wait' AND expires>? ORDER BY expires LIMIT 5",now).all()
  return Response.json(rows.results.map(x=>({id:x.id,...JSON.parse(x.payload).question,seconds:Math.ceil((x.expires-now)/1000)})),{headers:{'Cache-Control':'no-store'}})
 }
 if(!env.VOICE_PATH||u.pathname!=='/voice/'+env.VOICE_PATH||req.method!=='POST')return reject()
 const data=new URLSearchParams(await req.text())
 const input=(data.get('SpeechResult')||'').slice(0,260)
 const key=u.searchParams.get('step')
 const id=crypto.randomUUID()
const baseUrl = env.PUBLIC_BASE_URL || u.origin
const action = baseUrl + u.pathname + '?step=' + id
 let hops=0
 const ask=async(text,state={})=>{
  if(hops>=9)return finish(text+' Thanks for calling Iverson Cookies.')
  await sql("INSERT INTO checks VALUES(?,?,?,'talk')",id,JSON.stringify({...state,hops,reply:text}),now+90000).run()
  return xml('<Gather input="speech" action="'+esc(action)+'" method="POST" speechTimeout="auto" timeout="7" language="en-US">'+say(text)+'</Gather>'+say('Thanks for calling. Goodbye!'))
 }
 const hold=(link,q,n)=>xml((n===0?say('Let me check '+(q.dollars?'$'+q.dollars+' worth of ':q.qty===1?'on ':q.qty+' ')+q.flavor+' with the team. One moment, please.'):n===2?say('Thanks for waiting. I’m still checking.'): '')+'<Pause length="5"/><Redirect method="POST">'+esc(link)+'</Redirect>')
 if(!key){
  await clean()
  return ask('Thanks for calling Iverson Cookies! I’m Cookie, the bakery’s virtual assistant. How can I help you today?')
 }
 const row=await sql('SELECT * FROM checks WHERE id=? AND expires>?',key,now).first()
 if(!row)return finish('Sorry, I couldn’t reach the counter. Nothing has been reserved. Please try again in a few minutes.')
 const prior=JSON.parse(row.payload)
 hops=(prior.hops||0)+1
 if(row.result==='wait'){
  if(hops>=9){await sql('DELETE FROM checks WHERE id=?',key).run();return finish('Sorry, I couldn’t reach the counter. Please try again later.')}
  await sql("UPDATE checks SET payload=? WHERE id=? AND result='wait'",JSON.stringify({...prior,hops,polls:prior.polls+1}),key).run()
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
  const words={yes:'the team has enough '+f+' right now.',no:'we’re out of '+f+' right now.',few:'there are only a few '+f+' left.',batch:'the team is baking more '+f+'. I don’t have a time for the next batch yet.'}
  const answer='For this practice check, '+words[row.result]+(/arrive soon/.test(note)?note:'')+' Nothing’s reserved.'
  return hops>=8?finish(answer+' Thanks for calling!'):ask(answer+' Anything else I can help with?',{last:prior.question})
 }
 if(!input||/^(?:(?:okay|ok|great|perfect|no|nope|that.s all|that.s it|goodbye|bye|hang up|thank you|thanks|no thanks|have a good day)[,.! ]*)+$/i.test(input.trim()))return finish('Thanks for calling Iverson Cookies. Have a great day!')
 if(hops>=9)return finish('Thanks for calling Iverson Cookies. Please call back for another check.')
 const result=turn(input,prior,true)
 if(result.question){
  await sql("INSERT INTO checks VALUES(?,?,?,'wait')",id,JSON.stringify({question:result.question,hops,polls:0}),now+32000).run()
  return hold(action,result.question,0)
 }
 if(/payment|prepay|card information/i.test(result.reply))return finish(result.reply)
 return ask(result.reply||'What flavor should I check?',result)
}
