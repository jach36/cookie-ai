import { automaticGuidance } from "./automatic-guidance.mjs";
import { parseReviewCallback } from "./review-schema.mjs";
import { constantTimeEqual } from "../square/webhook.mjs";

export const REVIEW_CALLBACK_PATH = "/api/reviews";
export const REVIEW_MAX_BODY_BYTES = 32768;
export const REVIEW_TIMESTAMP_SKEW_SEC = 300;

const json = (body, status) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

function logReview(event, fields) {
  console.log(JSON.stringify({ event, ...fields }));
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return hex(digest);
}

export async function signReviewPayload(secret, timestamp, rawBody) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  return `sha256=${hex(mac)}`;
}

export async function verifyReviewSignature({ secret, timestamp, rawBody, signature, nowMs = Date.now() }) {
  if (!secret || !timestamp || !signature) return { ok: false, reason: "missing" };
  if (!/^\d{10,13}$/.test(timestamp)) return { ok: false, reason: "timestamp" };
  const ts = timestamp.length === 13 ? Math.floor(Number(timestamp) / 1000) : Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "timestamp" };
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - ts) > REVIEW_TIMESTAMP_SKEW_SEC) return { ok: false, reason: "skew" };
  const expected = await signReviewPayload(secret, timestamp, rawBody);
  const provided = signature.trim().toLowerCase();
  if (!constantTimeEqual(expected, provided)) return { ok: false, reason: "signature" };
  return { ok: true };
}

function reviewEnabled(env) {
  return String(env?.REVIEW_CALLBACK_ENABLED ?? "").trim().toLowerCase() === "true";
}

async function readRawBody(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > REVIEW_MAX_BODY_BYTES) {
    return { error: json({ error: "payload_too_large" }, 413) };
  }
  const reader=request.body?.getReader();
  if(!reader) return {error:json({error:"empty"},400)};
  const bytes=new Uint8Array(REVIEW_MAX_BODY_BYTES);
  let used=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done) break;
      if(value.length+used>bytes.length) {
        await reader.cancel();
        return {error:json({error:"payload_too_large"},413)};
      }
      bytes.set(value,used);
      used+=value.length;
    }
    return {rawBody:new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,used))};
  } catch {return {error:json({error:"invalid_body"},400)};}
}

function childInserts(db, reviewPk, payload, autoEnabled) {
  const statements = [];
  payload.issues.forEach((issue, index) => {
    statements.push(db.prepare(
      "INSERT INTO review_issues (id, review_pk, idx, type, severity, turn_index, quoted_cookie_text, explanation, confidence, tool_used, expected_tool, topic, owner_question) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), reviewPk, index, issue.type, issue.severity, issue.turnIndex, issue.quotedCookieText, issue.explanation, issue.confidence, issue.toolUsed ?? null, issue.expectedTool ?? null, issue.topic ?? null, issue.ownerQuestion ?? null));
  });
  payload.lessons.forEach((lesson, index) => {
    const automatic=autoEnabled ? automaticGuidance(lesson) : null;
    statements.push(db.prepare(
      "INSERT INTO review_lessons (id, review_pk, idx, situation, guidance, applies_to_json, confidence, status) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), reviewPk, index, lesson.situation, automatic ?? lesson.guidance, JSON.stringify(lesson.appliesTo), lesson.confidence, automatic ? "auto_approved" : "pending_approval"));
  });
  payload.regressionTests.forEach((test, index) => {
    statements.push(db.prepare(
      "INSERT INTO review_regression_tests (id, review_pk, idx, name, customer_turns_json, expected_behaviors_json, failure_class, status) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), reviewPk, index, test.name, JSON.stringify(test.customerTurns), JSON.stringify(test.expectedBehaviors), test.failureClass, "pending_approval"));
  });
  payload.suggestedResponses.forEach((item, index) => {
    statements.push(db.prepare(
      "INSERT INTO review_suggested_responses (id, review_pk, idx, turn_index, original, improved, variants_json) VALUES (?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), reviewPk, index, item.turnIndex, item.original, item.improved, JSON.stringify(item.variants ?? [])));
  });
  return statements;
}

async function findExisting(db, conversationId, reviewId) {
  const byReview = await db.prepare(
    "SELECT id, conversation_id, review_id, payload_hash, status, revision FROM call_reviews WHERE review_id = ?"
  ).bind(reviewId).first();
  const current = await db.prepare(
    "SELECT id, conversation_id, review_id, payload_hash, status, revision FROM call_reviews WHERE conversation_id = ? AND superseded_by IS NULL"
  ).bind(conversationId).first();
  return { byReview, current };
}

export async function handleReviewCallback(request, env, db, deps = {}) {
  const url = new URL(request.url);
  if (url.pathname !== REVIEW_CALLBACK_PATH) return null;

  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!reviewEnabled(env)) {
    return json({ error: "review_callback_disabled" }, 503);
  }
  if (!env?.REVIEW_CALLBACK_SECRET || env.REVIEW_CALLBACK_SECRET===env.REVIEW_WEBHOOK_SECRET) {
    return json({ error: "review_callback_not_configured" }, 503);
  }
  if (!db) {
    return json({ error: "database_unavailable" }, 503);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return json({ error: "unsupported_media_type" }, 400);
  }

  const body = await readRawBody(request);
  if (body.error) return body.error;
  const rawBody = body.rawBody;

  const timestamp = request.headers.get("X-Review-Timestamp");
  const signature = request.headers.get("X-Review-Signature");
  const verified = await verifyReviewSignature({
    secret: env.REVIEW_CALLBACK_SECRET,
    timestamp,
    rawBody,
    signature,
    nowMs: deps.nowMs ?? Date.now(),
  });
  if (!verified.ok) {
    logReview("review_callback_unauthorized", { reason: verified.reason });
    return json({ error: "unauthorized" }, 401);
  }

  let parsedJson;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const parsed = parseReviewCallback(parsedJson);
  if (!parsed.success) {
    return json({
      error: "invalid_review",
      issues: parsed.error.issues.slice(0, 20).map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    }, 422);
  }

  const payload = parsed.data;
  const payloadHash = await sha256Hex(rawBody);
  try {
    return await storeReview(db,payload,payloadHash,rawBody,deps,env);
  } catch {
    return json({error:"storage_failed"},500);
  }
}

async function storeReview(db,payload,payloadHash,rawBody,deps,env) {
  const conversation = await db.prepare("SELECT conversation_id AS id FROM review_requests WHERE id=?").bind(payload.conversationId).first();
  if (!conversation) {
    logReview("review_callback_unknown_conversation", { conversationId: payload.conversationId, reviewId: payload.reviewId });
    return json({ error: "unknown_conversation" }, 404);
  }

  const existing = await findExisting(db, conversation.id, payload.reviewId);
  if (existing.byReview) {
    if (existing.byReview.payload_hash === payloadHash) {
      logReview("review_callback_duplicate", { conversationId: payload.conversationId, reviewId: payload.reviewId });
      return json({ ok: true, duplicate: true, reviewId: payload.reviewId, status: existing.byReview.status }, 200);
    }
    return json({ error: "review_id_conflict" }, 409);
  }

  const incomingRevision = payload.revision ?? 1;
  if (!existing.current && incomingRevision!==1) return json({error:"invalid_revision"},409);
  if (existing.current) {
    if (existing.current.payload_hash === payloadHash) {
      return json({ ok: true, duplicate: true, reviewId: existing.current.review_id, status: existing.current.status }, 200);
    }
    const canRevise = existing.current.status === "rejected" && incomingRevision === existing.current.revision + 1;
    if (!canRevise) {
      logReview("review_callback_conflict", { conversationId: payload.conversationId, reviewId: payload.reviewId, currentStatus: existing.current.status });
      return json({ error: "conversation_review_conflict", currentReviewId: existing.current.review_id, currentStatus: existing.current.status }, 409);
    }
  }

  const reviewPk = crypto.randomUUID();
  const receivedAt = deps.nowMs ?? Date.now();
  const statements = [
    db.prepare(
      `INSERT INTO call_reviews (
        id, conversation_id, review_id, schema_version, revision, payload_hash, payload_json,
        reviewer_provider, reviewer_model, reviewer_version, verdict, confidence,
        scores_json, requests_json, missing_knowledge_json, status, reviewed_at, received_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      reviewPk, conversation.id, payload.reviewId, payload.schemaVersion, incomingRevision, payloadHash, rawBody,
      payload.reviewer.provider, payload.reviewer.model, payload.reviewer.version, payload.verdict, payload.confidence,
      JSON.stringify(payload.scores), JSON.stringify(payload.requests), JSON.stringify(payload.missingKnowledge),
      "pending_approval", Date.parse(payload.reviewedAt), receivedAt,
    ),
    ...childInserts(db, reviewPk, payload, env?.AUTO_GUIDANCE_ENABLED !== "false" && !conversation.id.startsWith("sample-")),
  ];
  if (existing.current) {
    statements.unshift(db.prepare(
      "UPDATE call_reviews SET superseded_by = ? WHERE id = ? AND status = 'rejected' AND superseded_by IS NULL"
    ).bind(reviewPk, existing.current.id));
  }

  try {
    statements.push(db.prepare("UPDATE review_requests SET status='completed',completed_at=? WHERE id=?").bind(receivedAt,payload.conversationId));
    await db.batch(statements);
  } catch (error) {
    const raced = await findExisting(db, conversation.id, payload.reviewId);
    if (raced.byReview?.payload_hash === payloadHash || raced.current?.payload_hash === payloadHash) {
      return json({ ok: true, duplicate: true, reviewId: payload.reviewId, status: "pending_approval" }, 200);
    }
    if(raced.byReview || raced.current?.id!==existing.current?.id) return json({error:"review_conflict"},409);
    console.error("Review callback insert failed", error?.name ?? "Error");
    return json({ error: "storage_failed" }, 500);
  }

  logReview("review_callback_stored", {
    conversationId: payload.conversationId,
    reviewId: payload.reviewId,
    verdict: payload.verdict,
    issueCount: payload.issues.length,
    revision: incomingRevision,
  });
  return json({ ok: true, duplicate: false, reviewId: payload.reviewId, status: "pending_approval" }, 201);
}
