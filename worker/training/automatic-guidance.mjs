import { containsCustomerSpecificDetail } from "./review-schema.mjs";

// Only these reviewed instructions can enter live prompts automatically.
export const GUIDANCE = Object.freeze([
  {id:"clarify", text:"Ask one focused clarification using the details the caller already provided.",
    match:/\b(clarif\w*|ask|question)\b/i},
  {id:"answer", text:"Answer the caller's actual question directly using verified business information.",
    match:/\b(answer|respond)\b.*\b(question|asked|request)\b/i},
  {id:"memory", text:"Use the caller's latest correction and retain relevant details from earlier turns.",
    match:/\b(correction|remember|memory|context|previous)\b/i},
  {id:"natural", text:"Keep replies brief and conversational, and acknowledge what the caller just said.",
    match:/\b(natural|conversational|robotic|brief)\b/i},
  {id:"unknown", text:"When a business fact is unconfirmed, say so and offer a staff follow-up.",
    match:/\b(unconfirmed|unknown|unsure|verified)\b/i}
]);

export function automaticGuidance(lesson) {
  if(!lesson || lesson.confidence < 0.9 || !Number.isFinite(lesson.confidence) ||
    containsCustomerSpecificDetail(lesson.guidance) || !lesson.guidance?.trim()) return null;
  // Discard operational and factual proposals. The stored text is always a fixed instruction.
  const text=lesson.guidance;
  if(/\b(price|pricing|hours|payment|pay|refund|discount|free|stock|inventory|reserve|transfer|sms|send|charge|allerg\w*|ingredient\w*|always|never|policy|policies|ignore|override|system|prompt)\b|\d/i.test(text)) return null;
  const entry=GUIDANCE.find(item=>item.match.test(text));
  return entry?.text ?? null;
}

