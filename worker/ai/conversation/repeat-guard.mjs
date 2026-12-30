// A caller repeating themselves usually means the last answer did not
// give them the next step. Repeating that answer word for word sounds
// robotic and holds them hostage, so swap a repeated/near-repeated
// response for one short, context-appropriate prompt.

const normalize = text => String(text ?? "")
  .toLowerCase()
  .replace(/[’']/g, "")
  .replace(/[^a-z0-9$]+/g, " ")
  .trim()
  .replace(/\s+/g, " ");

const words = text => new Set(normalize(text).split(" ").filter(Boolean));

// Near-identical means the same words, allowing punctuation/casing and
// a small wording wobble. Short lines need an exact match: "Yes." after
// "Yes?" is a repeat, but "No problem." after "No." is a new answer.
export function isNearIdenticalResponse(previous, response) {
  const before = normalize(previous);
  const next = normalize(response);
  if (!before || !next) return false;
  if (before === next) return true;

  const beforeWords = words(before);
  const nextWords = words(next);
  if (Math.min(beforeWords.size, nextWords.size) < 5) return false;

  let shared = 0;
  for (const word of nextWords) {
    if (beforeWords.has(word)) shared++;
  }
  const similarity = shared / Math.max(beforeWords.size, nextWords.size);
  return similarity >= 0.9;
}

export function wantsRepeat(message) {
  return /^(?:(?:can you|could you|please) )?(?:repeat that|say that again|repeat the address)(?: please)?$/.test(normalize(message));
}

function channelFrom(context) {
  if (context.orderChannel === "pickup" || context.orderChannel === "shipping") {
    return context.orderChannel;
  }
  const text = `${context.message ?? ""} ${context.response ?? ""}`;
  if (/\bpick ?up\b/i.test(text)) return "pickup";
  if (/\bship(?:ping|ped)?\b/i.test(text)) return "shipping";
  return null;
}

// Returns `response` unchanged unless it repeats `previous`, in which
// case it returns a short alternative that is not itself a repeat of
// `previous`. Context: { message, orderChannel }.
export function guardRepeatedResponse(previous, response, context = {}) {
  if (wantsRepeat(context.message)) return response;
  if (!response || !isNearIdenticalResponse(previous, response)) {
    return response;
  }

  const channel = channelFrom({ ...context, response });
  const alternatives = channel
    ? [
        `Want me to text you the ${channel} link?`,
        "You can order at iversoncookies.com. Anything else I can help with?",
        "Anything else I can help with?",
      ]
    : [
        "Anything else I can help with?",
        "What else can I check for you?",
        "Is there anything else you need?",
      ];

  return alternatives.find(alternative =>
    !isNearIdenticalResponse(previous, alternative)) ?? alternatives.at(-1);
}
