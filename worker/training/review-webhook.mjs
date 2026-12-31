import { reviewFacts } from "./bakery-knowledge.mjs";
// A signed callback may arrive separately. Its HTTP response is only a delivery receipt.
const routineURL = /^https:\/\/api2\.cursor\.sh\/automations\/webhook\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function redact(text) {
  return text.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|(?:\+?\d[\s().-]*){7,}/gi,"[redacted]");
}

export function buildReviewPayload(record) {
  const turns=[];
  let remaining=12000;
  for(const {role,text} of record.transcript) {
    const clean=redact(text);
    if(clean.length>remaining || turns.length>=100) break;
    turns.push({speaker:role==="caller"?"customer":"cookie",text:clean});
    remaining-=clean.length;
  }
  return {
    conversationId:crypto.randomUUID(),outcome:record.outcome,
    truncated:turns.length<record.transcript.length,turns
  };
}

export async function sendForReview(env,record,db) {
  const review={provider:"grok-bot",stage:"review",delivery:"skipped"};
  if(record.channel!=="voice" || !record.turnCount) return {...review,stage:"skip",reason:"no caller speech"};
  if(env.POST_CALL_REVIEW!=="true" || env.REVIEW_WEBHOOK_ENABLED!=="true") return {...review,reason:"routine disabled"};
  const url=env.REVIEW_WEBHOOK_URL?.trim();
  const secret=env.REVIEW_WEBHOOK_SECRET?.trim();
  if(!secret || !routineURL.test(url)) return {...review,reason:"check routine configuration"};
  const payload=buildReviewPayload(record);
  if(!payload.turns.some(t=>t.speaker==="customer")) return {...review,reason:"no usable caller turns"};
  const facts=await reviewFacts(db,payload.turns.filter(t=>t.speaker==="customer").map(t=>t.text).join(" "));
  if(facts.length) payload.verifiedBakeryFacts=facts;
  review.reviewId=payload.conversationId;
  if(db) {
    await db.prepare("INSERT INTO review_requests(id,conversation_id,provider,created_at) VALUES (?,?,?,?)")
      .bind(review.reviewId,record.id,review.provider,Date.now()).run();
  }
  const receipt=await deliver(url,secret,payload,review);
  if(db) {
    const sent=receipt.delivery==="accepted";
    await db.prepare("UPDATE review_requests SET status=?,sent_at=? WHERE id=? AND status='pending'")
      .bind(sent?"sent":"failed",sent?Date.now():null,review.reviewId).run();
  }
  return receipt;
}

async function deliver(url,secret,payload,review) {
  try {
    const response=await fetch(url,{
      // Workers accepts manual redirects. A 3xx fails the ok check without forwarding credentials.
      method:"POST",redirect:"manual",signal:AbortSignal.timeout(5000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret},
      body:JSON.stringify(payload)
    });
    if(response.ok) return {...review,delivery:"accepted",reason:"Routine accepted. Check external reviews or Grok chat."};
    return {...review,delivery:"failed",reason:"Routine HTTP "+response.status};
  } catch {
    return {...review,delivery:"failed",reason:"Routine delivery unconfirmed"};
  }
}
