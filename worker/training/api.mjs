import { pageStart } from "./review-page.mjs";
import { knowledgePage } from "./bakery-knowledge.mjs";
import { decisions } from "./decisions.mjs";
// Training-loop review API + page. Same auth guard as the counter:
// allowlisted staff via OpenAI Sites headers or verified Cloudflare
// Access JWT (see worker/auth/staff.mjs). Unauthenticated requests
// get 404 (same as /counter) so the surface isn't advertised.
import {
  listConversations, getConversation, labelConversation, exportTestCases,
} from "./capture.mjs";
import { trainingExamples } from "./review.mjs";
import { reviewerMetrics } from "./metrics.mjs";
import { trainingEmail, isStaff } from "../auth/staff.mjs";

export { isStaff };

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Minimal review page: failure queue first (unanswered / negative /
// transfer_no_answer / error), label good/bad + failure tag + expected
// response inline. Server-rendered; labeling posts to the API.
async function reviewPage(request, env, db) {
  const url = new URL(request.url);
  const search = (url.searchParams.get("q") || "").trim().slice(0,120);
  const page = Math.max(0,Math.min(10000,Math.floor(Number(url.searchParams.get("page"))||0)));
  const filters = {
    search, offset:page*30,
    stage: url.searchParams.get("stage") || undefined,
    outcome: url.searchParams.get("outcome") || undefined,
    sentiment: url.searchParams.get("sentiment") || undefined,
    label: url.searchParams.get("label") || undefined,
  };
  const rows = await listConversations(db, { ...filters, limit: 31 });
  const cards = rows.slice(0,30).map(r => `
    <article>
      <details><summary><strong>${escapeHtml(r.caller || "Unknown caller")}</strong><time> · ${new Date(r.startedAt).toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"})} ET</time></summary>
      <div class="call-info"><strong>${escapeHtml(r.outcome)}</strong> · ${escapeHtml(r.sentiment)}
      · ${escapeHtml(r.channel)} · ${escapeHtml(r.caller ?? "")}
      · ${new Date(r.startedAt).toLocaleString("en-US", { timeZone: "America/New_York" })}
      · topics: ${escapeHtml(r.topics.join(", "))}
      ${r.label ? `· labeled <b>${escapeHtml(r.label)}</b>` : ""}</header>
      ${r.flags.aiReview ? `<p>AI review &middot; <strong>${escapeHtml(r.flags.aiReview.stage)}</strong>
        ${escapeHtml([r.flags.aiReview.intent, r.flags.aiReview.tag !== "none" && r.flags.aiReview.tag,
          r.flags.aiReview.reason, r.flags.aiReview.reviewId, r.flags.approvedIntent ? r.flags.aiReview.retrieval : r.flags.aiReview.stage==="training" && "not approved", r.flags.aiReview.confidence != null && Math.round(r.flags.aiReview.confidence*100)+"% confidence"].filter(Boolean).join(" / "))}
        ${r.label ? "(staff decision overrides AI)" : ""}</p>` : ""}
      ${r.flags.aiReview ? [r.flags.aiReview.lesson,r.flags.aiReview.suggestedReply,r.flags.aiReview.scenario].map((text,i)=>text ? "<p><strong>"+["Lesson","Proposed reply","Test question"][i]+"</strong> "+escapeHtml(text)+"</p>" : "").join("") : ""}
      <h3>Conversation</h3><pre>${escapeHtml(r.transcript.map((t,i) =>
        (i === r.flags.aiReview?.turn ? ">> " : "") +
        (t.role === "caller" ? "Caller: " : "Cookie: ") + t.text).join("\n"))}</pre>
      <form class="review-form" data-id="${escapeHtml(r.id)}">
        <label>Call rating <select name="label"><option value="bad">bad</option><option value="good" ${r.label==="good" ? "selected" : ""}>good</option></select></label>
        <label>Failure reason <select name="failureTag" data-initial="${escapeHtml(r.failureTag || (r.flags.aiReview?.tag !== "none" && r.flags.aiReview?.tag) || "")}">
          <option value="">tag…</option><option>misunderstood</option>
          <option>wrong_answer</option><option>missing_knowledge</option>
          <option>robotic</option><option>gave_up</option>
          <option>bad_transfer</option><option>other</option>
        </select></label>
        <label>Cookie should have said <input name="expectedResponse" value="${escapeHtml(r.expectedResponse)}" placeholder="Cookie should have said…" size="50"></label>
        ${r.flags.aiReview?.stage==="training" ? `<label><input type="checkbox" name="approveIntent" ${r.flags.approvedIntent ? "checked" : ""}>Approve caller question and intent for retrieval (good calls only)</label>` : ""}
        <button>Save label</button>
      </form>
      </details>
    </article>`).join("\n");
  return new Response(`${pageStart("All conversations")}<main class="inbox"><style>.inbox .search,.inbox .review-form{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:16px 0}.inbox input,.inbox select,.inbox button{font:inherit;border:1px solid #897369;border-radius:10px;padding:10px;max-width:100%}.inbox button{padding:10px 18px}.inbox .search input{flex:1;min-width:160px}.inbox article summary{font-size:1.2rem}.inbox time,.inbox .call-info{color:#69554b}.inbox pre{font:inherit;white-space:pre-wrap;background:#faf6ef;padding:16px;border-radius:12px}.inbox .review-form label{display:block}.inbox .filters{margin:1rem 0}.inbox summary:focus-visible{outline:3px solid #ac5e00}</style><h1>All Conversations</h1><p>Browse calls and messages, search transcripts, and review Cookie’s responses.</p><form class="search" method="get"><label for="q">Search calls</label><input id="q" name="q" value="${escapeHtml(search)}" placeholder="Number, last 4 digits, or transcript"><button>Search</button><a href="/training">Clear</a></form>

<details class="filters"><summary>Review queues and filters</summary><p>Review queues &middot; <a href="/training?stage=training">Training candidates</a> &middot;
<a href="/training?stage=regression">Regression cases</a> &middot;
<a href="/training?stage=review">Needs review</a> &middot;
<a href="/training?stage=skip">Skipped</a> &middot;
<a href="/training?stage=staff">Staff decisions</a> &middot;
<a href="/api/conversations/metrics">Reviewer agreement</a> ·
<a href="/api/conversations/examples">Export intent examples (JSON)</a></p>
<p>Filter: <a href="/training">all</a> ·
<a href="/training?outcome=unanswered">unanswered</a> ·
<a href="/training?outcome=transfer_no_answer">transfer no-answer</a> ·
<a href="/training?sentiment=negative">negative</a> ·
<a href="/training?outcome=transferred">transferred</a> ·
<a href="/api/conversations/export">export test cases (JSON)</a></p></details>
${cards || "<p>No conversations match.</p>"}<p>${page>0?'<a href="?q='+encodeURIComponent(search)+'&amp;page='+(page-1)+'">Newer calls</a> ':""}${rows.length>30?'<a href="?q='+encodeURIComponent(search)+'&amp;page='+(page+1)+'">Older calls</a>':""}</p>
<script>
document.querySelectorAll("form[data-id]").forEach(f => {
  f.elements.failureTag.value = f.elements.failureTag.dataset.initial;
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    data.approveIntent = data.approveIntent === "on";
    if (data.label === "good" || !data.failureTag) delete data.failureTag;
    const r = await fetch("/api/conversations/" + f.dataset.id + "/label", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(data)});
    if (r.ok) location.reload();
    else f.querySelector("button").textContent = "Failed";
  });
});
</script></main></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Returns a Response for /training and /api/conversations*, else null.
export async function handleTraining(request, env, db) {
  const url = new URL(request.url);
  const path = url.pathname;
  if(path==="/training/reviews") {
    const email=await trainingEmail(request,env);
    if(email && url.searchParams.get("tab")==="knowledge") return knowledgePage(request,db,email);
    return email ? decisions(request,db,email,env) : new Response("Unavailable",{status:404});
  }
  if (path !== "/training" && !path.startsWith("/api/conversations")) return null;
  if (!(await trainingEmail(request, env))) return new Response("Unavailable", { status: 404 });

  if (path === "/training") {
    if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
    return reviewPage(request, env, db);
  }
  if (path === "/api/conversations" && request.method === "GET") {
    return json(await listConversations(db, {
      stage: url.searchParams.get("stage") || undefined,
      outcome: url.searchParams.get("outcome") || undefined,
      sentiment: url.searchParams.get("sentiment") || undefined,
      label: url.searchParams.get("label") || undefined,
      channel: url.searchParams.get("channel") || undefined,
      unlabeled: url.searchParams.get("unlabeled") === "1",
      limit: url.searchParams.get("limit"),
    }));
  }
  if (path === "/api/conversations/metrics" && request.method === "GET") return json(await reviewerMetrics(db));
  if (path === "/api/conversations/examples" && request.method === "GET") {
    return json(await trainingExamples(db));
  }
  if (path === "/api/conversations/export" && request.method === "GET") {
    return json(await exportTestCases(db));
  }
  const labelMatch = path.match(/^\/api\/conversations\/([^/]+)\/label$/);
  if (labelMatch && request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) {
      return new Response("Unavailable", { status: 404 });
    }
    const body = await request.json().catch(() => null);
    if (!body) return json({ error: "invalid json" }, 400);
    const ok = await labelConversation(db, decodeURIComponent(labelMatch[1]), body, env);
    return json({ ok }, ok ? 200 : 400);
  }
  const idMatch = path.match(/^\/api\/conversations\/([^/]+)$/);
  if (idMatch && request.method === "GET") {
    const record = await getConversation(db, decodeURIComponent(idMatch[1]));
    return record ? json(record) : json({ error: "not found" }, 404);
  }
  return json({ error: "not found" }, 404);
}
