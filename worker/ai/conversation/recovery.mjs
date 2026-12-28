export const ASSIST = "How can I assist you today?";

// Keep the same recovery question across voice and text. A stock question with
// a missing detail is different from a message we didn't understand at all.
export function emptySpeech(text) {
  return !text.toLowerCase().replace(/\b(?:uh+|um+|er+m*|hm+|ah+|the|thing)\b/g, "").match(/[\p{L}\p{N}]/u);
}

export function recoverReply(text) {
  if (!text?.trim() || /(?:which|what)(?: kind| type)?(?: of)? (?:cookie )?(?:flavou?r|cookies?)|specific flavou?r|trouble (?:forming|understanding)|(?:didn.t|couldn.t|did not) (?:quite )?(?:catch|understand)|(?:repeat|rephrase) (?:that|your)|(?:not sure|unclear) what you/i.test(text)) return ASSIST;
  return text;
}
