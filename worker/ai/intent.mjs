import { z } from "zod";
import { normalizeFlavor } from "./normalize.mjs";
import { detectRuleBasedIntents } from "./rules.mjs";

export const intents = [
  "CHECK_INVENTORY",
  "BUSINESS_HOURS",
  "MENU",
  "PRICING",
  "RESERVATION",
  "TRANSFER",
  "REWARDS_BALANCE",
  "GENERAL",
  "GOODBYE",
  "UNKNOWN",
];

export const intentSchema = {
  type: "object",

  properties: {
    intents: {
      type: "array",
      minItems: 1,

      items: {
        type: "object",

        properties: {
          intent: {
            type: "string",
            enum: intents,
          },

          flavor: {
            type: ["string", "null"],
          },

          quantity: {
            type: ["integer", "null"],
            minimum: 1,
            maximum: 999,
          },

          dollarAmount: {
            type: ["number", "null"],
            minimum: 0,
          },

          day: {
            type: ["string", "null"],
          },
        },

        required: [
          "intent"
        ],

        additionalProperties: false,
      },
    },
  },

  required: ["intents"],
  additionalProperties: false,
};

const singleIntent = z.object({
  intent: z.enum(intents),

  flavor: z.string()
    .max(100)
    .nullable()
    .default(null),

  quantity: z.number()
    .int()
    .min(1)
    .max(999)
    .nullable()
    .default(null),

  dollarAmount: z.number()
    .nonnegative()
    .finite()
    .nullable()
    .default(null),

  day: z.string()
    .max(50)
    .nullable()
    .default(null),
}).strict();

const validatedIntent = z.object({
  intents: z.array(singleIntent).min(1),
}).strict();

export async function detectIntent(
  userMessage,
  baseUrl = "http://ollama:11434",
  model = "qwen2.5:3b"
) {
  const ruleResult = detectRuleBasedIntents(userMessage);

  if (ruleResult) {
    return validatedIntent.parse(ruleResult);
  }
  
  const systemPrompt = `
You are the intent recognition engine for Cookie,
a bakery AI receptionist.

Your job is to extract ALL customer intentions.

RULES:
- A customer message can contain multiple intents.
- Return a separate object for each distinct request.
- Return separate inventory intents for different flavors.
- Preserve the order of customer requests.
- Never invent missing information.- Omit all missing or irrelevant fields.
- Never output null values.
- Only include fields containing extracted information.
- Keep JSON as compact as possible.
- Never confuse dollar amounts with quantities.
- If customers correct themselves, use their final request.
- Ignore greetings when accompanied by actionable requests.
- Do not create duplicate intents for repeated requests.
- Extract the requested day for business hours.
- Treat sugar cookies as Snickerdoodles.
- Do not answer the customer.
- Do not execute any actions.
- Return only JSON.

EXAMPLES:

Customer: What time do you close and do you have
14 Snickerdoodles?

Expected intents:
1. BUSINESS_HOURS
2. CHECK_INVENTORY, Snickerdoodles, quantity 14

Customer: I need 7 chocolate chip cookies
and 14 peanut butter cookies.

Expected intents:
1. CHECK_INVENTORY, Chocolate Chip, quantity 7
2. CHECK_INVENTORY, Peanut Butter, quantity 14

Customer: Actually make that 21 instead of 14 Snickerdoodles.

Expected intents:
1. CHECK_INVENTORY, Snickerdoodles, quantity 21

Customer: Can I check my gift card balance
and speak to the owner?

Expected intents:
1. REWARDS_BALANCE
2. TRANSFER

Customer: How are you doing today?

Expected intents:
1. GENERAL

Customer: How much are your cookies?
Output: {"intents":[{"intent":"PRICING"}]}

Customer: What do your cookies cost?
Output: {"intents":[{"intent":"PRICING"}]}

Customer: How much is a bag and when do you close?
Output: {"intents":[{"intent":"PRICING"},{"intent":"BUSINESS_HOURS"}]}

`;

  const response = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      system: systemPrompt,
      prompt: userMessage,
      format: intentSchema,
      stream: false,
      options: {
        temperature: 0,
        num_predict: 512,
      },
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Ollama error: ${response.status}`);
  }

  const data = await response.json();

  const parsed = JSON.parse(data.response);

const result = validatedIntent.parse(parsed);

return {
  intents: result.intents.map((item) => ({
    ...item,
    flavor: normalizeFlavor(item.flavor),
  })),
};

}