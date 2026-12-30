import { z } from "zod";

export const REVIEW_SCHEMA_VERSION = "1";
export const REVIEW_TOOLS = ["SEARCH_MENU","OFFER_MENU","GET_HOURS","GET_MENU","GET_PRICING","CHECK_STOCK","COUNTER_PAUSED","EXPLAIN_PREPAYMENT","REQUEST_TRANSFER","VERIFY_CUSTOMER","GENERAL_CONVERSATION","END_CALL","NONE"];
export const ISSUE_TYPES = ["misunderstanding","incorrect_fact","missing_business_knowledge","incorrect_tool_selection","memory_failure","unnatural_response","missed_escalation","safety_prompt_injection"];
export const REQUEST_CATEGORIES = ["hours","price","menu","inventory","pickup","shipping","transfer","location","product","custom_order","other"];
export const FAILURE_CLASSES = ["misunderstood","wrong_answer","missing_knowledge","robotic","gave_up","bad_transfer","other"];

const bounded = (max) => z.string().trim().min(1).max(max);
const optionalBounded = (max) => z.string().trim().min(1).max(max).optional();
const confidence = z.number().min(0).max(1);
const scoreValue = z.number().int().min(1).max(5);
const turnIndex = z.number().int().min(0).max(200);

const PII_PATTERNS = [
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /https?:\/\/\S+/i,
  /(?:\+?\d[\s().-]*){7,}\d/,
  /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/,
];

export function containsCustomerSpecificDetail(value) {
  const text = String(value ?? "");
  return PII_PATTERNS.some((pattern) => pattern.test(text));
}

function rejectCustomerDetails(value, ctx, path) {
  if (containsCustomerSpecificDetail(value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: "customer-specific details are not allowed" });
  }
}

const score = z.object({
  score: scoreValue,
  rationale: optionalBounded(240),
}).strict();

const reviewer = z.object({
  provider: bounded(40),
  model: bounded(80),
  version: bounded(40),
}).strict();

const requestItem = z.object({
  summary: bounded(200),
  category: z.enum(REQUEST_CATEGORIES),
  fulfilled: z.enum(["yes", "partial", "no"]),
}).strict();

const issueItem = z.object({
  type: z.enum(ISSUE_TYPES),
  severity: z.enum(["low", "medium", "high"]),
  turnIndex,
  quotedCookieText: bounded(500),
  explanation: bounded(500),
  confidence,
  toolUsed: z.enum(REVIEW_TOOLS).optional(),
  expectedTool: z.enum(REVIEW_TOOLS).optional(),
  topic: optionalBounded(80),
  ownerQuestion: optionalBounded(240),
}).strict().superRefine((issue, ctx) => {
  if (issue.type === "incorrect_tool_selection") {
    if (!issue.toolUsed) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["toolUsed"], message: "toolUsed is required" });
    if (!issue.expectedTool) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expectedTool"], message: "expectedTool is required" });
  }
  if (issue.type === "missing_business_knowledge") {
    if (!issue.topic) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["topic"], message: "topic is required" });
    if (!issue.ownerQuestion) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ownerQuestion"], message: "ownerQuestion is required" });
  }
});

const suggestedResponse = z.object({
  turnIndex,
  original: bounded(500),
  improved: bounded(500),
  variants: z.array(z.object({
    condition: bounded(80),
    text: bounded(500),
  }).strict()).max(4).optional(),
}).strict();

const lessonItem = z.object({
  situation: bounded(200),
  guidance: bounded(280),
  appliesTo: z.array(z.enum(REQUEST_CATEGORIES)).min(1).max(6),
  confidence,
}).strict().superRefine((lesson, ctx) => {
  rejectCustomerDetails(lesson.situation, ctx, ["situation"]);
  rejectCustomerDetails(lesson.guidance, ctx, ["guidance"]);
});

const regressionTest = z.object({
  name: bounded(80),
  customerTurns: z.array(bounded(240)).min(1).max(6),
  expectedBehaviors: z.array(bounded(200)).min(1).max(6),
  failureClass: z.enum(FAILURE_CLASSES),
}).strict().superRefine((test, ctx) => {
  test.customerTurns.forEach((turn, index) => rejectCustomerDetails(turn, ctx, ["customerTurns", index]));
});

const missingKnowledge = z.object({
  topic: bounded(80),
  questionForOwner: bounded(240),
  evidenceTurnIndex: turnIndex.optional(),
}).strict();

export const reviewCallbackSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  conversationId: z.string().uuid(),
  reviewId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  reviewedAt: z.string().datetime({ offset: true }),
  reviewer,
  verdict: z.enum(["pass", "needs_attention", "fail"]),
  confidence,
  scores: z.object({
    fulfillment: score,
    accuracy: score,
    naturalness: score,
    empathy: score,
    contextualMemory: score,
    toolUse: score,
  }).strict(),
  requests: z.array(requestItem).max(8),
  issues: z.array(issueItem).max(12),
  suggestedResponses: z.array(suggestedResponse).max(8),
  lessons: z.array(lessonItem).max(8),
  regressionTests: z.array(regressionTest).max(8),
  missingKnowledge: z.array(missingKnowledge).max(8),
  status: z.literal("pending_approval").optional(),
  revision: z.number().int().min(1).max(20).optional(),
}).strict();

export function parseReviewCallback(input) {
  return reviewCallbackSchema.safeParse(input);
}
