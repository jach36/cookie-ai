import { indexCall } from "./rag.mjs";
import { reviewCall, stageSQL } from "./review.mjs";

// Call/SMS transcript capture + training-loop classification.
//
// Purpose: every real conversation becomes a labeled training example.
// Initial labels are deterministic. Voice calls can receive a second AI review. Capture must
// never break or delay a call: every repository function tolerates a
// missing table / missing db and swallows its own errors.

export const OUTCOMES = Object.freeze([
  "answered", "transferred", "transfer_no_answer",
  "unanswered", "abandoned", "error",
]);
export const SENTIMENTS = Object.freeze(["positive", "neutral", "negative"]);
export const FAILURE_TAGS = Object.freeze([
  "misunderstood", "wrong_answer", "missing_knowledge",
  "robotic", "gave_up", "bad_transfer", "other",
]);
export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const callerText = (transcript) =>
  transcript.filter(t => t.role === "caller").map(t => t.text).join("\n");
const cookieText = (transcript) =>
  transcript.filter(t => t.role === "cookie").map(t => t.text).join("\n");

// Sentiment from signals already visible in the transcript: explicit
// frustration/complaint language and repeated clarification loops are
// negative; thanks/praise are positive. Frustration wins over thanks
// (a polite-but-failed call is still a training failure).
export function classifySentiment(transcript = [], flags = {}) {
  const caller = callerText(transcript);
  const cookie = cookieText(transcript);
  const clarifications =
    (cookie.match(/could you (say|repeat)|say that again|which (flavor|one) did you mean/gi) || []).length;
  const negative =
    flags.frustrated === true ||
    /\b(frustrat\w*|disappointed|angry|upset|terrible|awful|useless|ridiculous|wasted|never mind|forget it|this is (stupid|dumb)|not helpful|sold out again)\b/i.test(caller) ||
    clarifications >= 2;
  if (negative) return "negative";
  const positive =
    /\b(thank(s| you)|great|perfect|awesome|wonderful|love (it|this)|sounds good|that'?s (great|perfect|helpful))\b/i.test(caller);
  return positive ? "positive" : "neutral";
}

const TOPIC_PATTERNS = [
  ["hours", /\b(open|close[sd]?|closing|hours?)\b/i],
  ["price", /\b(price|cost|how much|\$\d|dollars?)\b/i],
  ["menu", /\b(flavors?|menu|kinds? of cookies?)\b/i],
  ["inventory", /\b(in stock|left|available|do you have|how many)\b/i],
  ["pickup", /\b(pick ?up|order ahead|platter)\b/i],
  ["shipping", /\b(ship|shipping|deliver|mail)\b/i],
  ["transfer", /\b(person|human|manager|owner|someone|transfer|connect me)\b/i],
  ["location", /\b(where|address|located|directions?)\b/i],
];

export function extractTopics(transcript = [], flags = {}) {
  const all = transcript.map(t => t.text).join("\n");
  const topics = TOPIC_PATTERNS.filter(([, re]) => re.test(all)).map(([name]) => name);
  if (flags.transferRequested && !topics.includes("transfer")) topics.push("transfer");
  if (flags.inventoryRequested && !topics.includes("inventory")) topics.push("inventory");
  if (flags.linkTexted && !topics.includes("pickup")) topics.push("pickup");
  return topics;
}

// Outcome rules (in priority order):
//  error              - an exception/error line ended the exchange
//  transfer_no_answer - dialed the shop, nobody picked up
//  transferred        - handed off to a live agent
//  abandoned          - caller left after greeting / one turn, unresolved
//  unanswered         - ended on repair/clarification/can't-help copy
//  answered           - everything else (Cookie resolved it)
export function classifyOutcome({ transcript = [], flags = {} } = {}) {
  if (flags.error) return "error";
  if (flags.transferNoAnswer) return "transfer_no_answer";
  if (flags.transferred) return "transferred";
  const callerTurns = transcript.filter(t => t.role === "caller").length;
  const lastCookie = [...transcript].reverse().find(t => t.role === "cookie")?.text ?? "";
  const unresolved =
    flags.unresolved === true ||
    /could you (say|repeat)|say that again|i (don't|do not) have that|can't (help|confirm|transfer)|couldn't (confirm|finish|answer)|having trouble/i.test(lastCookie);
  const cookieTurns = transcript.filter(t => t.role === "cookie").length;
  if (!flags.resolved && (callerTurns === 0 ||
      (callerTurns === 1 && cookieTurns <= 1 && flags.callerHungUp))) {
    return "abandoned";
  }
  if (unresolved && !flags.resolved) return "unanswered";
  return "answered";
}

export function maskCaller(caller) {
  const digits = String(caller ?? "").replace(/\D/g, "");
  if (!digits) return null;
  return "***" + digits.slice(-4);
}

// Build a storage record from raw capture data. Pure; classification
// happens here so every channel categorizes identically.
export function buildConversationRecord({
  id, channel, caller, startedAt, endedAt = Date.now(),
  transcript = [], flags = {},
} = {}) {
  const clean = transcript
    .filter(t => t && typeof t.text === "string" && t.text.trim())
    .map(t => ({ role: t.role === "caller" ? "caller" : "cookie",
                 text: t.text.trim().slice(0, 2000), at: t.at ?? endedAt }));
  return {
    id: id || crypto.randomUUID(),
    channel: channel === "sms" ? "sms" : "voice",
    caller: caller || null,
    startedAt: startedAt ?? endedAt,
    endedAt,
    turnCount: clean.filter(t => t.role === "caller").length,
    transcript: clean,
    outcome: classifyOutcome({ transcript: clean, flags }),
    sentiment: classifySentiment(clean, flags),
    topics: extractTopics(clean, flags),
    flags,
  };
}

const COLUMNS =
  "id, channel, caller, started_at, ended_at, turn_count, transcript_json, " +
  "outcome, sentiment, topics_json, flags_json, label, failure_tag, " +
  "expected_response, reviewed_at";

function rowToRecord(row, { mask = false } = {}) {
  if (!row) return null;
  const parse = (v, fallback) => { try { return JSON.parse(v); } catch { return fallback; } };
  return {
    id: row.id, channel: row.channel,
    caller: mask ? maskCaller(row.caller) : row.caller,
    startedAt: row.started_at, endedAt: row.ended_at,
    turnCount: row.turn_count,
    transcript: parse(row.transcript_json, []),
    outcome: row.outcome, sentiment: row.sentiment,
    topics: parse(row.topics_json, []), flags: parse(row.flags_json, {}),
    label: row.label, failureTag: row.failure_tag,
    expectedResponse: row.expected_response, reviewedAt: row.reviewed_at,
  };
}

// Save one conversation + opportunistic 90-day retention sweep.
// Never throws: a training-log failure must not break a call.
export async function saveConversation(db, record) {
  if (!db || !record?.id) return false;
  try {
    const saved = await db.prepare(
      `INSERT ${record.channel === "voice" ? "OR IGNORE" : "OR REPLACE"} INTO conversations (${COLUMNS}) ` +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      record.id, record.channel, record.caller, record.startedAt,
      record.endedAt, record.turnCount, JSON.stringify(record.transcript),
      record.outcome, record.sentiment, JSON.stringify(record.topics),
      JSON.stringify(record.flags ?? {}), record.label ?? null,
      record.failureTag ?? null, record.expectedResponse ?? null,
      record.reviewedAt ?? null
    ).run();
    if (saved?.meta?.changes === 0) return false;
    await db.prepare("DELETE FROM conversations WHERE started_at < ?")
      .bind(Date.now() - RETENTION_MS).run();
    return true;
  } catch (error) {
    console.error("Conversation capture failed:", error.message);
    return false;
  }
}

// Register the save with ctx.waitUntil when available so the Worker
// is not terminated before the D1 insert lands (websocket close has
// no response keeping the isolate alive). Returns the save promise
// (resolves true/false, never rejects) so callers can also await it.
// The first voice capture wins, so repeated callbacks cannot replace staff work or start another review.
export function captureConversation(db, input, ctx = null, env = {}) {
  const record = buildConversationRecord(input);
  const saving = saveConversation(db, record);
  const enabled = record.channel === "voice" && env?.POST_CALL_REVIEW === "true";
  const background = enabled ? saving.then(ok => ok && reviewCall(db,record,env)) : saving;
  if (ctx?.waitUntil) {
    ctx.waitUntil(background);
    return saving;
  }
  return background.then(() => saving);
}

export async function listConversations(db, filters = {}) {
  if (!db) return [];
  const where = [], args = [];
  for (const [key, column] of [["outcome", "outcome"], ["sentiment", "sentiment"],
                               ["label", "label"], ["channel", "channel"]]) {
    if (filters[key]) { where.push(`${column} = ?`); args.push(filters[key]); }
  }
  if (filters.stage) { where.push(`(${stageSQL}) = ?`); args.push(filters.stage); }
  if (filters.unlabeled) where.push("label IS NULL");
  const search = String(filters.search ?? "").trim().slice(0,120).toLowerCase();
  if(search) {
    const digits = search.replace(/\D/g,"");
    where.push("(instr(lower(transcript_json),?)>0 OR instr(lower(outcome),?)>0 OR instr(lower(topics_json),?)>0 OR (? != '' AND instr(replace(replace(replace(replace(replace(caller,'+',''),'-',''),' ',''),'(',''),')',''),?)>0))");
    args.push(search,search,search,digits.length>=4?digits:"",digits);
  }
  const offset = Math.max(0,Math.min(1000000,Math.floor(Number(filters.offset)||0)));
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  try {
    const { results } = await db.prepare(
      `SELECT ${COLUMNS} FROM conversations` +
      (where.length ? " WHERE " + where.join(" AND ") : "") +
      (filters.offset == null ? " ORDER BY started_at DESC LIMIT ?" : " ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?")
    ).bind(...args, limit, ...(filters.offset == null ? [] : [offset])).all();
    // List view masks caller numbers; detail view shows full for follow-up.
    return (results ?? []).map(row => rowToRecord(row, { mask: true }));
  } catch (error) {
    console.error("Conversation list failed:", error.message);
    return [];
  }
}

export async function getConversation(db, id) {
  if (!db || !id) return null;
  try {
    const row = await db.prepare(
      `SELECT ${COLUMNS} FROM conversations WHERE id = ?`).bind(id).first();
    return rowToRecord(row);
  } catch {
    return null;
  }
}

export async function labelConversation(db, id, { label, failureTag, expectedResponse, approveIntent } = {}, env={}) {
  if (!db || !id) return false;
  if (label != null && !["good", "bad"].includes(label)) return false;
  if (failureTag != null && !FAILURE_TAGS.includes(failureTag)) return false;
  try {
    const approve=label==="good" && approveIntent===true;
    const record=approve ? await getConversation(db,id) : null;
    if(approve && record?.flags.aiReview?.stage!=="training") return false;
    const result = await db.prepare(
      "UPDATE conversations SET flags_json=json_set(flags_json,'$.approvedIntent',?), label = ?, failure_tag = ?, " +
      "expected_response = ?, reviewed_at = ? WHERE id = ?"
    ).bind(approve ? 1 : 0, label ?? null, failureTag ?? null,
           expectedResponse?.slice(0, 2000) ?? null, Date.now(), id).run();
    if(!result?.meta?.changes) return false;
    if(approve) {
      const status=await indexCall(db,record,record.flags.aiReview,env);
      await db.prepare("UPDATE conversations SET flags_json=json_set(flags_json,'$.aiReview.retrieval',?) WHERE id=? AND label='good' AND json_extract(flags_json,'$.approvedIntent')=1")
        .bind(status,id).run();
    }
    return true;
  } catch (error) {
    console.error("Conversation label failed:", error.message);
    return false;
  }
}

// Labeled-bad conversations become regression test cases: the caller
// input that failed, what Cookie should have said, and full context.
export async function exportTestCases(db) {
  if (!db) return [];
  try {
    const { results } = await db.prepare(
      `SELECT ${COLUMNS} FROM conversations WHERE label = 'bad' OR (${stageSQL}) = 'regression' ` +
      "ORDER BY started_at DESC LIMIT 500"
    ).all();
    return (results ?? []).map(row => {
      const record = rowToRecord(row, { mask: true });
      const ai = record.flags.aiReview;
      const lastCaller = record.transcript[ai?.turn]?.text ?? [...record.transcript].reverse()
        .find(t => t.role === "caller")?.text ?? "";
      return {
        id: record.id, channel: record.channel,
        input: lastCaller, expected: record.expectedResponse,
        proposedScenario: ai?.scenario, suggestedReply: ai?.suggestedReply,
        tag: record.failureTag ?? ai?.tag, outcome: record.outcome,
        sentiment: record.sentiment, topics: record.topics,
        transcript: record.transcript,
      };
    });
  } catch {
    return [];
  }
}

// Dial-result callback: if the shop didn't pick up, downgrade the
// most recent transferred record for this caller.
export async function markTransferResult(db, caller, dialStatus) {
  if (!db || !caller) return false;
  const noAnswer = ["no-answer", "busy", "failed", "canceled"].includes(dialStatus);
  if (!noAnswer) return false;
  try {
    const row = await db.prepare(
      "SELECT id FROM conversations WHERE caller = ? AND outcome = 'transferred' " +
      "ORDER BY started_at DESC LIMIT 1"
    ).bind(caller).first();
    if (!row) return false;
    await db.prepare(
      "UPDATE conversations SET outcome = 'transfer_no_answer' WHERE id = ?"
    ).bind(row.id).run();
    return true;
  } catch {
    return false;
  }
}
