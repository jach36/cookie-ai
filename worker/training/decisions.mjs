import { captureConversation } from "./capture.mjs";
import { containsCustomerSpecificDetail } from "./review-schema.mjs";

const tables=new Map([
  ["review","call_reviews"],["issues","review_issues"],["lessons","review_lessons"],
  ["regressionTests","review_regression_tests"],["suggestedResponses","review_suggested_responses"]
]);
const escape=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const headers={"Cache-Control":"no-store"};

export async function decisions(request,db,email,env) {
  const url=new URL(request.url);
  if(request.method==="POST") {
    if(request.headers.get("origin")!==url.origin) return new Response(null,{status:403});
    const form=await request.formData().catch(()=>null);
    const kind=form?.get("kind"),id=form?.get("id"),status=form?.get("status");
    if(kind==="sample" && env.REVIEW_SAMPLE_ENABLED==="true" && env.REVIEW_CALLBACK_ENABLED==="true" && env.REVIEW_CALLBACK_SECRET) {
      const sampleId="sample-"+crypto.randomUUID();
      const saved=await captureConversation(db,{id:sampleId,channel:"voice",flags:{synthetic:true,unresolved:true},
        transcript:[{role:"cookie",text:"Hello, this is Iverson Cookies. How may I help you?"},
          {role:"caller",text:"Do you sell cookie cakes for graduation parties?"},
          {role:"cookie",text:"My most popular flavors are chocolate chip and snickerdoodles."}]},null,
        {...env,POST_CALL_REVIEW:"true",REVIEW_AI_PROVIDER:"grok-bot",REVIEW_WEBHOOK_ENABLED:"true"});
      const receipt=saved && await db.prepare("SELECT id,status FROM review_requests WHERE conversation_id=?").bind(sampleId).first();
      return Response.json(receipt || {error:"Sample delivery unavailable. Check webhook configuration."},{status:receipt?200:503,headers});
    }
    const table=tables.get(kind);
    if(!table || !["approved","rejected"].includes(status) || typeof id!=="string") return new Response(null,{status:400});
    const args=[status,email,Date.now()];
    const action=kind==="review" && status==="rejected" ? "rejected":"approved";
    let set="status=?,"+action+"_by=?,"+action+"_at=?";
    if(kind==="lessons" && status==="approved") {
      const guidance=String(form.get("guidance")??"").trim();
      if(!guidance || guidance.length>280 || containsCustomerSpecificDetail(guidance)) return new Response("Invalid guidance",{status:400});
      set+=", guidance=?";
      args.push(guidance);
    }
    const guard=kind==="review" ? "superseded_by IS NULL AND status!='rejected'" :
      "review_pk IN (SELECT id FROM call_reviews WHERE superseded_by IS NULL AND status!='rejected')";
    const result=await db.prepare("UPDATE "+table+" SET "+set+" WHERE id=? AND "+guard).bind(...args,id).run();
    if(!result.meta.changes) return new Response("Review unavailable",{status:409});
    return Response.redirect(url.href,303);
  }
  if(request.method!=="GET") return new Response(null,{status:405});
  if(url.searchParams.has("export")) {
    const {results}=await db.prepare(`SELECT t.name,t.customer_turns_json,t.expected_behaviors_json,t.failure_class
      FROM review_regression_tests t JOIN call_reviews r ON t.review_pk=r.id
      WHERE t.status='approved' AND r.status='approved' AND r.superseded_by IS NULL LIMIT 500`).all();
    return Response.json(results.map(t=>({name:t.name,customerTurns:JSON.parse(t.customer_turns_json),
      expectedBehaviors:JSON.parse(t.expected_behaviors_json),failureClass:t.failure_class})),{headers});
  }
  const offset=Math.max(0,Number.parseInt(url.searchParams.get("offset"),10)||0);
  const {results}=await db.prepare(`SELECT r.*,c.transcript_json FROM call_reviews r JOIN conversations c ON c.id=r.conversation_id
    WHERE superseded_by IS NULL ORDER BY received_at DESC LIMIT 5 OFFSET ?`).bind(offset).all();
  const form=(kind,row)=>`<form method="post"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${escape(row.id)}">
    ${kind==="lessons" ? '<textarea name="guidance" maxlength="280">'+escape(row.guidance)+'</textarea>' : ""}
    <strong>${escape(row.status)}</strong> <button name="status" value="approved">Approve</button>
    <button name="status" value="rejected">Reject</button></form>`;
  let html=`<!doctype html><meta charset="utf-8"><title>Cookie reviews</title><style>body{max-width:850px;margin:auto;padding:1rem;font:16px system-ui}article{border-top:2px solid;padding:1em}pre{white-space:pre-wrap;overflow-wrap:anywhere}textarea{width:100%;height:5em}button{padding:.6rem;margin:.4rem}</style>
    <a href="/training">Training</a> · <a href="?export=1">Approved test cases</a>
    <h1>Call reviews</h1>Approve a review and each lesson or test separately. Rejecting a review retires it. Only approved guidance can influence tool selection.`;
  if(env.REVIEW_SAMPLE_ENABLED==="true") html+='<form method="post"><button name="kind" value="sample">Send one fictional graduation call to Grok Bot</button></form>';
  const stats=await db.prepare(`SELECT reviewer_provider,reviewer_model,verdict,count(*) AS calls,
    round(avg(json_extract(scores_json,'$.naturalness.score')),2) AS naturalness
    FROM call_reviews WHERE superseded_by IS NULL AND status='approved'
    AND conversation_id NOT LIKE 'sample-%' GROUP BY reviewer_provider,reviewer_model,verdict LIMIT 30`).all();
  if(stats.results.length) html+='<details><summary>Approved reviews by model and verdict</summary><pre>'+escape(JSON.stringify(stats.results,null,2))+'</pre></details>';
  for(const row of results) {
    const payload=JSON.parse(row.payload_json);
    const show=x=>"<pre>"+escape(JSON.stringify(x,null,2))+"</pre>";
    html+="<article><h2>"+(row.conversation_id.startsWith("sample-")?"Synthetic sample · ":"")+escape(row.verdict)+" · "+escape(payload.conversationId)+"</h2>"+
      show({reviewer:payload.reviewer,confidence:payload.confidence,scores:payload.scores,requests:payload.requests,missingKnowledge:payload.missingKnowledge})+
      "<details><summary>Original call</summary>"+show(JSON.parse(row.transcript_json))+"</details>";
    if(row.status==="rejected"){html+="Rejected</article>";continue;}
    html+=form("review",row);
    for(const [kind,table] of tables) {
      if(kind==="review" || !payload[kind].length) continue;
      const children=await db.prepare("SELECT * FROM "+table+" WHERE review_pk=? ORDER BY idx").bind(row.id).all();
      html+="<h3>"+kind+"</h3>";
      for(const child of children.results) html+=show(payload[kind][child.idx])+form(kind,child);
    }
    html+="</article>";
  }
  html+='<a href="?offset='+Math.max(0,offset-5)+'">Newer</a> · <a href="?offset='+(offset+5)+'">Older</a>';
  return new Response(html,{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"}});
}

export async function approvedGuidance(db,message) {
  const words=text=>new Set(text.toLowerCase().match(/[a-z]{4,}/g)?.filter(w=>!["what","that","this","with","when","have","your","from","about","would","they","could"].includes(w)));
  const query=words(message);
  if(!db || !query.size) return [];
  try {
    const {results}=await db.prepare(`SELECT l.situation,l.guidance,l.applies_to_json FROM review_lessons l
      JOIN call_reviews r ON r.id=l.review_pk JOIN conversations c ON c.id=r.conversation_id
      WHERE l.status='approved' AND r.status='approved' AND r.superseded_by IS NULL AND c.started_at>? AND c.id NOT LIKE 'sample-%'
      ORDER BY l.approved_at DESC LIMIT 80`).bind(Date.now()-90*86400000).all();
    return results.map(l=>({guidance:l.guidance,score:[...words(l.situation+" "+l.applies_to_json)].filter(w=>query.has(w)).length}))
      .filter(l=>l.score>0).sort((a,b)=>b.score-a.score).slice(0,2).map(l=>l.guidance);
  } catch {return [];}
}
