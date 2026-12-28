export const ASSIST_VARIANTS = Object.freeze([
  "What can I do for you?",
  "What were you looking for today?",
  "How can I help?",
  "What can I check for you?",
]);

// First variant, kept as the canonical fallback: callers outside the
// conversation layer compare against it to detect an unclear turn.
export const ASSIST = ASSIST_VARIANTS[0];

// Rotate the recovery question so a caller who is hard to understand
// does not hear the identical line twice in a row. Without a
// conversation there is nothing to avoid repeating, so return ASSIST.
export function nextAssist(conversation) {
  if (!conversation) return ASSIST;
  const avoid = conversation.lastAssist ?? conversation.lastResponse;
  const lastIndex = ASSIST_VARIANTS.indexOf(avoid);
  const selected = ASSIST_VARIANTS[(lastIndex + 1) % ASSIST_VARIANTS.length];
  conversation.lastAssist = selected;
  return selected;
}

export function isAssist(text) {
  return ASSIST_VARIANTS.includes(text);
}

// Keep the same recovery question across voice and text. A stock question with
// a missing detail is different from a message we didn't understand at all.
export function emptySpeech(text) {
  return !text.toLowerCase().replace(/\b(?:uh+|um+|er+m*|hm+|ah+|the|thing)\b/g, "").match(/[\p{L}\p{N}]/u);
}

export function recoverReply(text, conversation) {
  if (!text?.trim() || /(?:which|what)(?: kind| type)?(?: of)? (?:cookie )?(?:flavou?r|cookies?)|specific flavou?r|trouble (?:forming|understanding)|(?:didn.t|couldn.t|did not) (?:quite )?(?:catch|understand)|(?:repeat|rephrase) (?:that|your)|(?:not sure|unclear) what you/i.test(text)) return nextAssist(conversation);
  return text;
}
