import { getProvider } from "../providers/provider.mjs";

import { PERSONALITY } from "./personality-config.mjs";

import {
  buildSystemPrompt,
  buildConversationPrompt
} from "./prompt-builder.mjs";

import {
  selectSmallTalkResponse
} from "./small-talk.mjs";

import { ASSIST } from "./recovery.mjs";

export function validateReply(response, category) {
  if (typeof response !== "string") {
    return false;
  }

  const text = response.trim();

  if (!text) {
    return false;
  }

  const limits =
    PERSONALITY.responseLimits[category] ??
    PERSONALITY.responseLimits.CASUAL;

  const words = text.split(/\s+/).length;

  const sentences =
    text.match(/[.!?]+/g)?.length ?? 0;

  if (words > limits.maxWords) {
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
  provider = "ollama",
  baseUrl = "http://ollama:11434"
}) {
  try {
    const generate = getProvider(provider);

    const response = await generate({
      model,
      baseUrl,

      system: buildSystemPrompt(category),

      prompt: buildConversationPrompt(
        message,
        conversation
      ),

      temperature: PERSONALITY.temperature,

      maxTokens: PERSONALITY.maxTokens,

      timeoutMs: 10000
    });

    if (validateReply(response, category)) {
      return {
        response: response.trim(),
        source: "AI_GENERATED"
      };
    }

  } catch (error) {
    console.error(
      "Conversational generation failed:",
      error.message
    );
  }

  return {
    response:
      selectSmallTalkResponse(
        category,
        conversation
      ) ?? ASSIST,

    source: "PERSONALITY_FALLBACK"
  };
}

