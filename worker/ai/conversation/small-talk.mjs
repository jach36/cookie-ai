export const SMALL_TALK_TYPES = Object.freeze({
  GREETING: "GREETING",
  HOW_ARE_YOU: "HOW_ARE_YOU",
  THANK_YOU: "THANK_YOU",
  COMPLIMENT: "COMPLIMENT",
  POSITIVE_REPLY: "POSITIVE_REPLY",
  NEGATIVE_REPLY: "NEGATIVE_REPLY",
  CASUAL: "CASUAL",
});

const RESPONSES = {
    GREETING: [
    "Hi there! How can I help you today?",
    "Hello! How may I assist you?",
    "Hey there! What can I help you with?",
    ],

    HOW_ARE_YOU: [
    "I'm doing great, thanks for asking! How can I help?",
    "I'm doing well, thank you! What can I do for you today?",
    "I'm good, thanks! How may I assist you?",
    ],

    THANK_YOU: [
        "Of course!",
        "You're very welcome!",
        "Anytime!",
        "Happy to help!",
    ],

    COMPLIMENT: [
        "Aww, thank you!",
        "That's so sweet of you to say!",
        "I appreciate that, thank you!",
    ],

    POSITIVE_REPLY: [
        "That's good to hear!",
        "I'm glad to hear that!",
        "That's wonderful!",
    ],

    NEGATIVE_REPLY: [
        "I'm sorry to hear that. I hope things get better.",
        "Aw, I'm sorry. Hopefully your day turns around.",
        "That sounds like a rough day. I'm sorry to hear that.",
    ],
};

export function selectSmallTalkResponse(
  type,
  conversation
) {
  const responses = RESPONSES[type];

  if (!responses?.length) {
    return null;
  }

  const available = responses.filter(
    response =>
      response !== conversation.lastSmallTalkResponse
  );

  const options = available.length
    ? available
    : responses;

  const index = Math.floor(
    Math.random() * options.length
  );

  const selected = options[index];

  conversation.lastSmallTalkResponse = selected;

  return selected;
}

const PATTERNS = {
  GREETING:
    /^(?:hi|hey|hello|howdy|yo|good morning|good afternoon|good evening)(?: there| cookie)?$/i,

  HOW_ARE_YOU:
    /^(?:how are you|how are you doing|how's it going|how you doing|how have you been|how's your day)(?: today)?$/i,

  THANK_YOU:
    /^(?:thanks|thank you|thanks a lot|thank you so much|appreciate it|i appreciate it)$/i,

  COMPLIMENT:
    /^(?:you're awesome|you're amazing|you're the best|you rock|you're great)$/i,

  POSITIVE_REPLY:
    /^(?:good|great|pretty good|doing well|i'm good|i'm doing good|i'm doing well|can't complain)$/i,

  NEGATIVE_REPLY:
    /^(?:not great|not good|pretty bad|i've had better days|rough day)$/i,
};

export function detectSmallTalk(message) {
  if (typeof message !== "string") {
    return null;
  }

  const normalized = message
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.,!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  for (const [type, pattern] of Object.entries(PATTERNS)) {
    if (pattern.test(normalized)) {
      return type;
    }
  }

  return null;
}

