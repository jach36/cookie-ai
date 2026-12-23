import { z } from "zod";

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

export const validatedIntent = z.object({
  intents: z.array(singleIntent).min(1),
}).strict();
