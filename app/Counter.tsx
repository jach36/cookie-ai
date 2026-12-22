'use client'
import {useEffect,useRef,useState} from 'react'
type Check={id:string,flavor:string,qty:number,dollars:number,seconds:number}
export default function Counter(){
 const [rows,set]=useState<Check[]>([]),[msg,status]=useState('Connecting…'),[sound,enable]=useState(false)
 const audio=useRef<AudioContext|null>(null),seen=useRef(''),revision=useRef(0)
 function ding(){const a=audio.current;if(!a)return;const o=a.createOscillator(),g=a.createGain();o.frequency.value=700;g.gain.value=.09;o.connect(g).connect(a.destination);o.start();o.stop(a.currentTime+.25)}
 async function poll(id?:string,result?:string){
 const n=++revision.current
 try{
 const r=await fetch('/counter',id?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,result})}:{cache:'no-store'})
 if(!r.ok){status(r.status===404?'Only the owner can open this counter.':'Reconnecting…');set([]);return}
 const list=await r.json()
 if(n!==revision.current)return
 if(list.length&&seen.current!==list[0].id){seen.current=list[0].id;ding()}
 set(list);status(list.length?'Caller on hold':'Ready for a call')
 }catch{status('Connection lost. Retrying…')}
 }
 useEffect(()=>{poll();const t=setInterval(()=>poll(),2200);return()=>clearInterval(t)},[])
 return <><p role="status">{msg}</p>{rows.map(q=><article key={q.id}><strong>{q.seconds} seconds left</strong><h2>{q.dollars?'$'+q.dollars+' worth of':q.qty} {q.flavor}</h2><div>{[['yes','Available'],['no','Sold out'],['few','Only a few left'],['batch','More baking']].map(([k,v])=><button key={k} onClick={()=>poll(q.id,k)}>{v}</button>)}</div></article>)}
 {msg==='Ready for a call'&&<p>Keep this screen open. Ask Cookie for a flavor and quantity by phone, then answer here.</p>}
 <button className="quiet" onClick={()=>{audio.current??=new AudioContext();audio.current.resume();enable(true);ding()}}>{sound?'Test chime':'Enable chime'}</button></>
}
