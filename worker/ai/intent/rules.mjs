export function detectRuleBasedIntents(message) {
  const text = message.trim().toLowerCase();

  const pricingMatch = text.match(
    /^(?:(what time do you close(?: today)?)\s+and\s+)?how many cookies (?:come in|are in) (?:a |the )?(?:\$(\d+)|(\d+)[ -]dollars?) (?:bag|box)[?.!]*$/
  );

  if (!pricingMatch) {
    return null;
  }

  const intents = [];

  if (pricingMatch[1]) {
    intents.push({
      intent: "BUSINESS_HOURS",
      day: "today",
    });
  }

  intents.push({
    intent: "PRICING",
    dollarAmount: Number(pricingMatch[2] ?? pricingMatch[3]),
  });

  return { intents };
}