export const esc=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const names={issues:"What went wrong",suggestedResponses:"Better replies",lessons:"Lessons for Cookie",regressionTests:"Practice calls"};
const scores={fulfillment:"Answered the question",accuracy:"Accuracy",naturalness:"Natural conversation",empathy:"Empathy",contextualMemory:"Remembered details",toolUse:"Used the right tools"};
const verdict={fail:"Missed the request",needs_attention:"Needs attention",pass:"Handled well"};
const date=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
const list=items=>"<ul>"+items.map(item=>"<li>"+esc(item)+"</li>").join("")+"</ul>";
const badge=status=>'<span class="badge '+esc(status)+'">'+({approved:"Approved",rejected:"Rejected",auto_approved:"Automatically applied",pending_approval:"Awaiting review"}[status]??"Pending")+'</span>';

function decision(kind,row){
  const parent=kind==="review";
  const approved=row.status==="approved" || row.status==="auto_approved";
  return `<form method="post" id="item-${esc(row.id)}">
    <input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${esc(row.id)}">
    ${kind==="lessons"?`<label>What Cookie should do<textarea maxlength="280" name="guidance">${esc(row.guidance)}</textarea></label>`:""}
    <div class="actions">${badge(row.status)}
    ${approved && kind!=="lessons"?"":`<button name="status" value="approved">${approved?"Save changes":parent?"Approve review":"Approve"}</button>`}
    ${parent?'<details><summary>Reject review…</summary><p>This retires the entire review and its lessons. You can’t undo this here.</p>':""}
    ${row.status==="rejected"?"":`<button class="reject" name="status" value="rejected">${parent?"Reject entire review":"Reject"}</button>`}
    ${parent?"</details>":""}</div></form>`;
}

function describe(kind,x){
  switch(kind){
    case "lessons": return `<h3>${esc(x.situation)}</h3>`;
    case "issues": return `<h3>${esc(x.type.replaceAll("_"," "))}</h3><p>${esc(x.explanation)}</p><blockquote>${esc(x.quotedCookieText)}</blockquote>
      ${x.expectedTool?'<small>Suggested action · '+esc(x.expectedTool.replaceAll("_"," ").toLowerCase())+'</small>':""}`;
    case "suggestedResponses": return `<b>Cookie said</b><blockquote>${esc(x.original)}</blockquote><b>Suggested reply</b><p>${esc(x.improved)}</p>`+
      (x.variants??[]).map(v=>"<b>"+esc(v.condition)+"</b><p>"+esc(v.text)+"</p>").join("");
    case "regressionTests": return `<h3>${esc(x.name)}</h3><b>Caller</b>${list(x.customerTurns)}<b>What to check</b>${list(x.expectedBehaviors)}`;
  }
}

function card({row,groups,questions=[]},first,saved,offset){
  const p=JSON.parse(row.payload_json);
  const sample=row.conversation_id.startsWith("sample-");
  const transcript=JSON.parse(row.transcript_json);
  const title=transcript.find(t=>t.role==="caller")?.text || p.requests[0]?.summary || "Call review";
  const closed=row.status==="rejected";
  return `<article id="call-${esc(row.id)}">
    <div class="line"><small>${sample?"Practice call · ":""}${date.format(row.started_at??row.received_at)}</small><strong class="${esc(p.verdict)}">${verdict[p.verdict]}</strong></div>
    <h2>${esc(title.length>160?title.slice(0,157)+"…":title)}</h2>
    <p>${esc(p.issues[0]?.explanation ?? p.requests[0]?.summary ?? "No issues flagged.")}</p>
    ${sample?"<p class=note>This sample won’t change how Cookie answers customers.</p>":""}
    <details><summary>Read the call</summary>${transcript.map(t=>`<p class="turn ${t.role==="caller"?"caller":""}"><b>${t.role==="caller"?"Caller":"Cookie"}</b>${esc(t.text)}</p>`).join("")}</details>
    <details><summary>Scores and requests</summary>${Object.entries(p.scores).map(([key,x])=>`<div class="line"><b>${scores[key]}</b><strong>${x.score} / 5</strong></div><p>${esc(x.rationale)}</p>`).join("")}
    ${list(p.requests.map(x=>x.summary+" · Answered? "+x.fulfilled))}
    <small>Reviewed by ${esc(p.reviewer.provider)} · ${esc(p.reviewer.model)} · Reference ${esc(p.conversationId)}</small></details>
    ${sample && p.missingKnowledge.length?"<h3>Practice questions</h3>"+list(p.missingKnowledge.map(item=>item.questionForOwner)):""}
    ${questions.length?"<h3>Questions for the bakery</h3>"+questions.map(q=>knowledgeForm({...q,offset})).join(""):""}
    ${closed?`<div id="item-${esc(row.id)}">${badge(row.status)}</div>`:`<section><b>Do you agree with this review?</b><p>Approve the review and choose which lessons to keep separately.</p>${decision("review",row)}</section>`}
    ${["lessons","regressionTests","suggestedResponses","issues"].map(kind=>{
      const rows=groups[kind]??[];
      if(!rows.length)return "";
      return `<details ${(first&&kind==="lessons")||rows.some(item=>item.id===saved)?"open":""}><summary>${names[kind]} <span>${rows.length}</span></summary>${rows.map((item,i)=>`<section><small>${i+1} of ${rows.length}</small>${describe(kind,p[kind][item.idx])}${decision(kind,item)}</section>`).join("")}</details>`;
    }).join("")}
  </article>`;
}

export function renderReviews(cards,stats,offset,sample,saved,performance=""){
  return `${pageStart("Call reviews")}
<main><h1>Call reviews</h1><p>See what callers asked and help Cookie improve.</p>
<div id="performance">${performance}</div><p class="note">Eligible conversational lessons apply automatically. You can reject them below.</p>
${cards.map((c,i)=>card(c,i===0,saved,offset)).join("")||"<p>No reviews on this page.</p>"}
<div class="line">${offset?'<a href="?offset='+(offset-5)+'">← Newer reviews</a>':""}${cards.length===5?'<a href="?offset='+(offset+5)+'">Older reviews →</a>':""}</div>
<details><summary>Reports and testing</summary><a href="?export=1">Export approved practice calls</a>
${stats.map(s=>`<p>${esc(s.reviewer_model)} · ${esc(s.verdict)} · ${s.calls} calls · Natural conversation ${s.naturalness}/5</p>`).join("")}
${sample?'<form method="post"><button name="kind" value="sample">Send a practice call to Grok Bot</button></form>':""}</details></main></html>`;
}

export function pageStart(title){
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Iverson Cookies</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf6ee;color:#37261e;font:1.125rem/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
main,nav{width:min(92%,880px);margin:auto}header{background:#45271f;color:#fff6e8}nav,.line,.actions{display:flex;align-items:center;justify-content:space-between;gap:.65rem;flex-wrap:wrap}
nav{padding:12px 0;font:bold 1.3rem Georgia,serif}nav a{color:inherit;font:1rem system-ui}a,summary{color:#185848;font-weight:650;cursor:pointer;padding:12px 0;display:inline-block}
summary{display:list-item;min-height:50px}summary span{background:#e5efe9;border-radius:20px;padding:2px 10px}details{border-top:1px solid #dfd6cb;padding:4px 0}
h1,h2{font: bold clamp(2rem,5vw,3rem)/1.16 Georgia,serif;margin:1.8rem 0 .6rem}h2{font-size:clamp(1.55rem,4vw,2rem);margin:1rem 0}
h3,p{margin:.55rem 0 1rem}h3:first-letter{text-transform:uppercase}small,.note{font-size:1rem;color:#69554b}
article{background:white;border:1px solid #ded2c3;border-radius:20px;margin:1.4rem 0;padding:clamp(14px,4vw,32px);box-shadow:0 4px 14px #46271f09}
section,.turn,blockquote{background:#faf6ef;border-radius:12px;padding:16px;margin:0 0 16px}blockquote,.caller{background:#eaf4ed}section blockquote{background:white}.turn b{display:block}
button,textarea{font:inherit}textarea{display:block;width:100%;min-height:10rem;padding:12px;border:1px solid #897369;border-radius:10px;margin:8px 0 16px;background:white;color:inherit}
button{border:1px solid #185848;border-radius:10px;background:#185848;color:white;min-height:48px;padding:10px 18px;cursor:pointer;font-weight:650}
.reject,.fail,.needs_attention{color:#993c22}.reject{background:white;border-color:#bc897b}.approved,.pass{color:#185848}.badge{font-weight:650;font-size:1rem}.actions{justify-content:flex-start}.actions .badge{margin-right:auto}.actions details{border:0}
:focus-visible{outline:4px solid #ac5e00;outline-offset:3px}button:hover{filter:brightness(.92)}:target{scroll-margin-top:20px}main{padding-bottom:4rem}
@media(max-width:550px){section{padding:12px}.actions .badge{width:100%}textarea{min-height:14rem}button{flex:auto}ul{padding-left:1.4rem}}
nav a[aria-current]{background:#fff6e8;color:#45271f;padding:10px 14px;border-radius:12px;font-weight:700;text-decoration:none}.performance svg{display:block;margin:12px 0}.performance .line{display:flex;justify-content:space-between;gap:12px}.kb textarea{min-height:6rem}.kb label{display:block;font-weight:650}.kb textarea{font-weight:400}.kb summary{min-height:44px}</style><header><nav>Iverson Cookies <a href="/training" ${title==="All conversations"?'aria-current="page"':""}>All conversations</a><a href="/training/reviews" ${title==="Call reviews"?'aria-current="page"':""}>Call reviews</a><a href="/training/reviews?tab=knowledge" ${title==="Knowledge Base"?'aria-current="page"':""}>Knowledge Base</a></nav></header>
`;
}
export function knowledgeForm({question="",entry,review,idx,skipped,offset=0,readOnly}) {
  if(readOnly) return "<p>"+esc(question)+"</p>";
  const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
  const fields=review ? hidden("review",review)+hidden("idx",idx)+hidden("offset",offset) : "";
  const start='<form class="kb" method="post" action="/training/reviews?tab=knowledge">'+fields;
  const heading='<b>'+esc(question)+'</b>';
  if(review && entry) return '<section>'+heading+'<p class="approved">Saved in Knowledge Base</p><blockquote>'+esc(entry.answer)+'</blockquote><a href="/training/reviews?tab=knowledge#answer-'+esc(entry.revision)+'">Edit answer</a></section>';
  if(review && skipped) return '<section>'+start+heading+'<p>Skipped</p><button name="action" value="restore">Answer now</button></form></section>';
  return '<section'+(entry?' id="answer-'+esc(entry.revision)+'"':'')+'>'+start+
    (question ? heading+hidden("question",question) : '<label>Question<textarea name="question" maxlength="240" required placeholder="What might a caller ask?"></textarea></label>')+
    (entry?hidden("revision",entry.revision):"")+
    '<label>Answer for callers<textarea name="answer" maxlength="500" required placeholder="Write a short answer Cookie can say out loud.">'+esc(entry?.answer)+'</textarea></label>'+
    '<p class="note">Save only public bakery facts. Leave out customer details, live stock and changing hours.</p>'+
    '<div class="actions"><button name="action" value="save">'+(entry?'Save changes':'Save &amp; Teach Cookie')+'</button>'+
    (review?'<button class="reject" name="action" value="skip" formnovalidate>Skip</button>':'')+
    '</div></form>'+
    (entry?'<details class="kb"><summary class="reject">Remove answer...</summary><p>Cookie will stop using this saved answer.</p>'+start+hidden("question",question)+hidden("revision",entry.revision)+'<button class="reject" name="action" value="remove">Confirm removal</button></form></details>':'')+
    '</section>';
}
