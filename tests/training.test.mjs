import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOutcome, classifySentiment, extractTopics, maskCaller,
  buildConversationRecord, saveConversation, listConversations,
  labelConversation, exportTestCases, markTransferResult, RETENTION_MS,
} from "../worker/training/capture.mjs";
import { handleTraining } from "../worker/training/api.mjs";
import { handleSmsWebhook } from "../worker/voice/sms.mjs";
import { createVoiceSession, cleanupVoiceSession, captureTurn } from "../worker/voice/session.mjs";
import { handleVoiceEvent } from "../worker/voice/handlers.mjs";

// Minimal fake D1 understanding the exact queries capture.mjs issues.
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() {
          if (/^INSERT OR (?:IGNORE|REPLACE) INTO conversations/.test(sql)) {
            const [id, channel, caller, started_at, ended_at, turn_count,
              transcript_json, outcome, sentiment, topics_json, flags_json,
              label, failure_tag, expected_response, reviewed_at] = this.args;
            rows.set(id, { id, channel, caller, started_at, ended_at, turn_count,
              transcript_json, outcome, sentiment, topics_json, flags_json,
              label, failure_tag, expected_response, reviewed_at });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("DELETE FROM conversations")) {
            for (const [id, r] of rows) if (r.started_at < this.args[0]) rows.delete(id);
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE conversations SET flags_json=json_set") && sql.includes("label = ?")) {
            const r = rows.get(this.args[5]);
            if (!r) return { meta: { changes: 0 } };
            const [approvedIntent,...values]=this.args;
            r.flags_json=JSON.stringify({...JSON.parse(r.flags_json),approvedIntent});
            [r.label, r.failure_tag, r.expected_response, r.reviewed_at] = values;
            return { meta: { changes: 1 } };
          }
          if (sql.includes("transfer_no_answer")) {
            const r = rows.get(this.args[0]);
            if (r) r.outcome = "transfer_no_answer";
            return { meta: { changes: 1 } };
          }
          throw new Error("unexpected run: " + sql);
        },
        async first() {
          if (sql.includes("WHERE caller = ?")) {
            return [...rows.values()]
              .filter(r => r.caller === this.args[0] && r.outcome === "transferred")
              .sort((a, b) => b.started_at - a.started_at)[0] ?? null;
          }
          return rows.get(this.args[0]) ?? null;
        },
        async all() {
          let out = [...rows.values()];
          if (sql.includes("label = 'bad'")) out = out.filter(r => r.label === "bad");
          // crude filter support for listConversations equality clauses
          const clauses = [...sql.matchAll(/(\w+) = \?/g)].map(m => m[1]);
          clauses.forEach((col, i) => { out = out.filter(r => r[col] === this.args[i]); });
          if (sql.includes("label IS NULL")) out = out.filter(r => !r.label);
          out.sort((a, b) => b.started_at - a.started_at);
          return { results: out.slice(0, this.args.at(-1)) };
        },
      };
    },
  };
}

const T = (caller, cookie) => [
  { role: "cookie", text: "Hi, thanks for calling Iverson Cookies, this is Cookie.", at: 1 },
  { role: "caller", text: caller, at: 2 },
  { role: "cookie", text: cookie, at: 3 },
];

test("outcome classification rules", () => {
  assert.equal(classifyOutcome({ transcript: T("hours?", "Open till 7."), flags: {} }), "answered");
  assert.equal(classifyOutcome({ transcript: T("person", "Connecting."), flags: { transferred: true } }), "transferred");
  assert.equal(classifyOutcome({ transcript: T("person", "Connecting."), flags: { transferred: true, transferNoAnswer: true } }), "transfer_no_answer");
  assert.equal(classifyOutcome({ transcript: T("blorp?", "Could you say that again?"), flags: {} }), "unanswered");
  assert.equal(classifyOutcome({ transcript: [{ role: "cookie", text: "Hi!", at: 1 }], flags: { callerHungUp: true } }), "abandoned");
  assert.equal(classifyOutcome({ transcript: T("hi", "Sorry, trouble."), flags: { error: true } }), "error");
});

test("sentiment and topics are deterministic", () => {
  assert.equal(classifySentiment(T("this is frustrating, wasted trip", "Sorry.")), "negative");
  assert.equal(classifySentiment(T("thanks, perfect!", "Anytime.")), "positive");
  assert.equal(classifySentiment(T("what time do you close?", "7 PM.")), "neutral");
  const topics = extractTopics(T("how much is a party platter for pickup?", "$35."));
  assert.ok(topics.includes("price") && topics.includes("pickup"));
  assert.equal(maskCaller("+13015550123"), "***0123");
});

test("repository: save, list masked, label, export, retention", async () => {
  const db = fakeDb();
  const old = buildConversationRecord({
    id: "old", channel: "voice", caller: "+13015550123",
    startedAt: Date.now() - RETENTION_MS - 1000,
    transcript: T("hours?", "7 PM."), flags: {},
  });
  await saveConversation(db, old);
  const rec = buildConversationRecord({
    id: "c1", channel: "voice", caller: "+13015550123",
    startedAt: Date.now(), transcript: T("do you have blorp?", "Could you say that again?"),
    flags: {},
  });
  assert.equal(rec.outcome, "unanswered");
  await saveConversation(db, rec);
  assert.equal(db.rows.has("old"), false, "retention sweep deletes >90d");

  const list = await listConversations(db, { outcome: "unanswered" });
  assert.equal(list.length, 1);
  assert.equal(list[0].caller, "***0123");

  assert.equal(await labelConversation(db, "c1", {
    label: "bad", failureTag: "misunderstood",
    expectedResponse: "We don't carry that flavor.",
  }), true);
  assert.equal(await labelConversation(db, "c1", { label: "meh" }), false);

  const cases = await exportTestCases(db);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].input, "do you have blorp?");
  assert.equal(cases[0].expected, "We don't carry that flavor.");
  assert.equal(cases[0].tag, "misunderstood");
});

test("save tolerates missing table/db", async () => {
  assert.equal(await saveConversation(null, { id: "x" }), false);
  const broken = { prepare() { throw new Error("no such table"); } };
  assert.equal(await saveConversation(broken, buildConversationRecord({
    transcript: T("hi", "hello"), flags: {},
  })), false);
});

test("markTransferResult downgrades latest transferred record", async () => {
  const db = fakeDb();
  await saveConversation(db, buildConversationRecord({
    id: "t1", channel: "voice", caller: "+13015550123", startedAt: Date.now(),
    transcript: T("person please", "Connecting you."), flags: { transferred: true },
  }));
  assert.equal(await markTransferResult(db, "+13015550123", "completed"), false);
  assert.equal(await markTransferResult(db, "+13015550123", "no-answer"), true);
  assert.equal(db.rows.get("t1").outcome, "transfer_no_answer");
});

test("SMS exchange is captured", async () => {
  const db = fakeDb();
  const req = new Request("https://example.com/sms/secret", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      AccountSid: "ACtest", From: "+13015550123",
      To: "+13015550199", Body: "what time do you close?",
    }),
  });
  const res = await handleSmsWebhook(req, { TWILIO_ACCOUNT_SID: "ACtest" }, db, {
    validate: async () => true,
    runAgent: async () => ({ response: "We close at 7 PM.", responseSource: "FAST_PATH" }),
  });
  assert.equal(res.status, 200);
  await new Promise(r => setTimeout(r, 10));
  const rows = [...db.rows.values()];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel, "sms");
  assert.equal(rows[0].outcome, "answered");
});

test("relay session captures greeting, turns, and saves on cleanup", async () => {
  const db = fakeDb();
  const session = createVoiceSession();
  session.env = {};
  const sent = [];
  const socket = { readyState: 1, send: m => sent.push(JSON.parse(m)) };
  await handleVoiceEvent(
    { type: "setup", sessionId: "s1", callSid: "CA123", from: "+13015550123" },
    session, socket, db);
  captureTurn(session, "caller", "what time do you close?");
  captureTurn(session, "cookie", "We close at 7 PM tonight.");
  await cleanupVoiceSession(session, db);
  await new Promise(r => setTimeout(r, 10));
  const row = db.rows.get("CA123");
  assert.ok(row, "saved under callSid");
  const transcript = JSON.parse(row.transcript_json);
  assert.match(transcript[0].text, /Do you have a custom order/);
  assert.equal(row.outcome, "answered");
  // second cleanup does not duplicate/overwrite
  await cleanupVoiceSession(session, db);
  assert.equal(db.rows.size, 1);
});

test("training API requires staff auth and serves labeled export", async () => {
  const db = fakeDb();
  await saveConversation(db, buildConversationRecord({
    id: "c9", channel: "sms", caller: "+13015550123", startedAt: Date.now(),
    transcript: T("blorp?", "Could you say that again?"), flags: {},
  }));
  const env = { OWNER_EMAIL: "owner@example.com" };
  const anon = await handleTraining(
    new Request("https://example.com/api/conversations"), env, db);
  assert.equal(anon.status, 404);

  const staff = {
    "oai-authenticated-user-email": "owner@example.com",
    "oai-authenticated-user-id": "u1",
  };
  const list = await handleTraining(new Request(
    "https://example.com/api/conversations?outcome=unanswered",
    { headers: staff }), env, db);
  assert.equal(list.status, 200);
  assert.equal((await list.json())[0].caller, "***0123");

  const labeled = await handleTraining(new Request(
    "https://example.com/api/conversations/c9/label", {
      method: "POST",
      headers: { ...staff, origin: "https://example.com",
                 "Content-Type": "application/json" },
      body: JSON.stringify({ label: "bad", failureTag: "other",
                             expectedResponse: "Nope." }),
    }), env, db);
  assert.equal(labeled.status, 200);

  const exported = await handleTraining(new Request(
    "https://example.com/api/conversations/export", { headers: staff }), env, db);
  assert.equal((await exported.json()).length, 1);

  const page = await handleTraining(new Request(
    "https://example.com/training", { headers: staff }), env, db);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /All Conversations/);
});

test("cleanup registers waitUntil and awaits save (close-handler loss regression)", async () => {
  const db = fakeDb();
  // Slow D1: insert lands only after a tick. Old fire-and-forget
  // cleanup resolved before the row existed; on websocket close the
  // Worker could then be terminated and the row lost.
  const slowDb = {
    rows: db.rows,
    prepare(sql) {
      const stmt = db.prepare(sql);
      const run = stmt.run.bind(stmt);
      stmt.run = async () => {
        await new Promise(r => setTimeout(r, 20));
        return run();
      };
      return stmt;
    },
  };
  const session = createVoiceSession();
  session.callSid = "CA-close";
  session.capture = {
    caller: "+13015550123", startedAt: Date.now(),
    transcript: T("hours?", "We're open 10 AM to 8 PM today."), flags: {},
  };
  const waited = [];
  const ctx = { waitUntil: p => waited.push(p) };
  await cleanupVoiceSession(session, slowDb, ctx);
  assert.equal(waited.length, 1, "save registered with ctx.waitUntil");
  assert.ok(db.rows.get("CA-close"), "row present when cleanup resolves");
  await Promise.all(waited);
  // Duplicate cleanup (close + error) stays a single row.
  await cleanupVoiceSession(session, slowDb, ctx);
  assert.equal(db.rows.size, 1);
});
