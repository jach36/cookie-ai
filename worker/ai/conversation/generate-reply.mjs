import { getProvider } from "../providers/provider.mjs";

import { PERSONALITY } from "./personality-config.mjs";

import {
  buildSystemPrompt,
  buildConversationPrompt
} from "./prompt-builder.mjs";

import {
  selectSmallTalkResponse
} from "./small-talk.mjs";

import { nextAssist } from "./recovery.mjs";

export function validateReply(response, category) {
  // "We" and "our" are allowed: Cookie says "I" for herself and
  // "we" for the bakery, like a person at the counter would.
  if (typeof response !== "string" || /[<>*#\[\]()\n]|\p{Extended_Pictographic}|\b(?:i understand how you feel|as an ai|i can confirm)\b/iu.test(response)) {
    return false;
  }

  const text = response.trim();

  if (!text) {
    return false;
  }

  if (/\b(?:text|sms|on file|send|payment link)\b|Iverson Cookies|what can I get|what would you like to (?:buy|have)/i.test(text)) return false;
  const limits =
    PERSONALITY.responseLimits[category] ??
    PERSONALITY.responseLimits.CASUAL;

  const words = text.split(/\s+/).length;

  const sentences =
    text.match(/[.!?]+/g)?.length ?? 0;

  if (/^(?:cookie|caller|assistant):/i.test(text) || words > limits.maxWords) {
    return false;
  }

  if (sentences > limits.maxSentences) {
    return false;
  }

  if (!/[.!?]$/.test(text)) {
    return false;
  }

  const restrictedContent =
    /\d|\$|\b(order|orders|inventory|stock|sold out|available|reserved|payment|credit card|open|closed|closing|price|dollars?|goodbye|hang up)\b/i;

  if (restrictedContent.test(text)) {
    return false;
  }

  return true;
}

export async function generateReply({
  message,
  category,
  conversation,
  model = "llama3.2:3b",
  ai,
  provider = "ollama",
  baseUrl = "http://ollama:11434",
  signal
}) {
  // Short social turns should not trigger a hold while the local model warms up.
  if (["GREETING", "HOW_ARE_YOU", "THANK_YOU", "COMPLIMENT", "POSITIVE_REPLY", "NEGATIVE_REPLY"].includes(category)) {
    return { response: selectSmallTalkResponse(category, conversation), source: "PERSONALITY" };
  }
  const longShift = /\b(?:long|rough|exhausting) (?:day|shift)|(?:off|done with) work\b/i.test(message);
  try {
    const generate = ai?.generate ?? getProvider(provider);

    const response = await generate({
      model,
      baseUrl,
      system: buildSystemPrompt(category),
      prompt: buildConversationPrompt( message, conversation),
      temperature: PERSONALITY.temperature,
      maxTokens: PERSONALITY.maxTokens,
      timeoutMs: 10000,
      signal,
    });

    if (validateReply(response, category) && response.trim() !== conversation.lastResponse) {
      return {
        response: response.trim(),
        source: "AI_GENERATED"
      };
    }

  } catch (error) {
    if (signal?.aborted) {
        throw error;
    }

    console.error(
        "Conversational generation failed:",
        error.name
    );
  }

  return {
    response: longShift ? "I hope you get a chance to relax." :
      selectSmallTalkResponse(
        category,
        conversation
      ) ?? nextAssist(conversation),

    source: "PERSONALITY_FALLBACK"
  };
}

