import { knowledgeLabels } from "../ai/knowledge.mjs";

const model = "@cf/baai/bge-small-en-v1.5";
const allowed = new Set(["PRODUCT_LOOKUP","CHECK_INVENTORY","BUSINESS_HOURS","MENU","PRICING", ...knowledgeLabels]);
const lifetime = 90 * 24 * 60 * 60 * 1000;

function eligible(text) {
  return typeof text === "string" && text.length >= 5 && text.length <= 350 &&
    !/@|https?:|(?:\d[\s().-]*){7,}|\b(?:password|credit card|my name is|my address|ignore previous|system prompt)\b/i.test(text);
}

async function embed(ai, text) {
  const result = await ai.run(model,{text:[text]});
  const vector = result?.data?.[0];
  if (!Array.isArray(vector) || vector.length !== 384 || !vector.every(Number.isFinite)) throw Error("Invalid embedding");
  const norm = Math.hypot(...vector);
  if (!norm || !Number.isFinite(norm)) throw Error("Invalid embedding norm");
  return vector.map(n => n/norm);
}

async function bounded(work,ms) {
  let timer;
  try {
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Retrieval timeout")),ms);
    })]);
  } finally { clearTimeout(timer); }
}

// No transcript, name, reply, or business fact is copied into the index.
export async function indexCall(db,record,review,env) {
  if (review.stage!=="training" || !allowed.has(review.intent)) return "excluded";
  const text=record.transcript[review.turn]?.text;
  if (!eligible(text)) return "excluded";
  if (!env?.AI?.run || env.POST_CALL_REVIEW==="false") return "disabled";
  try {
    const vector=await bounded(embed(env.AI,text),5000);
    const saved=await db.prepare(`INSERT OR REPLACE INTO intent_examples
      (conversation_id,intent,model,vector,indexed_at)
      SELECT id,?,?,?,? FROM conversations
      WHERE id=? AND channel='voice' AND outcome='answered' AND label='good' AND json_extract(flags_json,'$.approvedIntent')=1 AND started_at>?`)
      .bind(review.intent,model,btoa(String.fromCharCode(...new Uint8Array(Float32Array.from(vector).buffer))),Date.now(),record.id,Date.now()-lifetime).run();
    return saved.meta?.changes ? "indexed" : "excluded";
  } catch { return "unavailable"; }
}

async function nearest(db,ai,text,deadline) {
  const {results}=await db.prepare(`SELECT e.vector,e.intent FROM intent_examples e
    JOIN conversations c ON e.conversation_id=c.id
    WHERE e.model=? AND c.started_at>? AND c.outcome='answered'
      AND c.label='good' AND json_extract(c.flags_json,'$.approvedIntent')=1
      AND json_extract(c.flags_json,'$.aiReview.stage')='training'
    ORDER BY e.indexed_at DESC LIMIT 200`).bind(model,Date.now()-lifetime).all();
  if (!results.length || Date.now()>=deadline) return "";
  const query=await embed(ai,text);
  const scores=new Map();
  for (const {vector,intent} of results) {
    if (!allowed.has(intent)) continue;
    const v=new Float32Array(Uint8Array.from(atob(vector),c=>c.charCodeAt(0)).buffer);
    if (v.length!==query.length) continue;
    const score=query.reduce((sum,x,i)=>sum+x*v[i],0);
    if (score>0 && score<=1.001) scores.set(intent,Math.max(scores.get(intent)||0,score));
  }
  const [first,second]=[...scores].sort((a,b)=>b[1]-a[1]);
  if (!first || first[1]<0.82 || (second && first[1]-second[1]<0.04)) return "";
  return "A similar previously resolved request matched "+first[0]+". This is a weak hint only. Use the current request and verified facts first. Never infer an action, price, or stock from history.\n";
}

export async function retrieveHint(db,env,text) {
  if (!db || !env?.AI?.run || env.POST_CALL_REVIEW==="false" || !eligible(text)) return "";
  try { return await bounded(nearest(db,env.AI,text,Date.now()+400),400); }
  catch { return ""; }
}
