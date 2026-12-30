import { liveCounterEnabled, counterPausedReply } from "../../inventory/live-counter.mjs";
import { z } from "zod";
import { MENU, PRICING } from "../../business/menu.mjs";
import { validateFlavor, validateDollarAmount } from "../../business/validation.mjs";
import { executeAction } from "../actions/executor.mjs";
import {
  generateConversationResponse,
  formatMenuAnswer,
  HOLD_LINE,
  ERROR_LINE,
} from "../conversation/response.mjs";
import { flavorNoun } from "../conversation/phrases.mjs";
import { enqueueRequest } from "../../inventory/requests/repository.mjs";

const flavor = z.string().trim().min(1).max(80).transform(validateFlavor).refine(Boolean);
const quantity = z.number().int().min(1).max(999);
const dollars = z.number().int().refine(validateDollarAmount);
const fields = {
  flavor: { type: "string", enum: MENU },
  quantity: { type: "integer", minimum: 1, maximum: 999, description: "Number of cookies explicitly requested" },
  dollarAmount: { type: "integer", minimum: PRICING.minimumPrice, maximum: PRICING.maximumPrice, multipleOf: PRICING.priceIncrement },
};
const noArgs = z.object({}).strict();
const definitions = new Map();
function register(name, description, schema, properties = {}, required = []) {
  definitions.set(name, { schema, tool: { type: "function", function: {
    name, description, parameters: { type: "object", properties, required, additionalProperties: false },
  } } });
}

register("getBusinessHours", "Check opening or closing times. Default is today.",
  z.object({ day: z.string().trim().min(1).max(40).optional() }).strict(),
  { day: { type: "string", description: "today, tomorrow, or requested day" } });
register("getMenu", "List flavors on the bakery menu. Does not check stock.", noArgs);
register("getPricing", "Price or package size. Supply quantity OR dollarAmount, never both.",
  z.object({ flavor: flavor.optional(), quantity: quantity.optional(), dollarAmount: dollars.optional() })
    .strict().refine(a => a.quantity === undefined || a.dollarAmount === undefined), fields);
register("checkInventory", "Check one flavor. Call once per requested flavor. Omit quantity if unknown.",
  z.object({ flavor, quantity: quantity.optional() }).strict(),
  { flavor: fields.flavor, quantity: fields.quantity }, ["flavor"]);
register("explainPrepayment", "Explain holds or reservations. Cannot place an order or take payment.", noArgs);
register("requestEmployeeConfirmation", "Ask staff once for all unresolved inventory checks from this turn. No arguments.", noArgs);

// Constrain numeric arguments to the units actually used in this turn.
// A model-supplied cookie count must never turn a dollar budget into an order.
export function amountHints(text) {
  const words = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  const tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
  const normalized = text.toLowerCase().replace(/-/g," ")
    .replace(/\bhalf (?:a )?dozen\b/g,"6").replace(/\b(?:a )?dozen\b/g,"12")
    .replace(/\b(?:a )?couple\b/g,"2")
    .replace(/\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (?:one|two|three|four|five|six|seven|eight|nine))?\b/g, phrase => {
      const [a,b] = phrase.split(" ");
      return String(tens.indexOf(a)*10 + (b ? words.indexOf(b) : 0));
    })
    .replace(/\b[a-z]+\b/g,w=>words.includes(w) ? String(words.indexOf(w)) : w);
  const money = [], counts = [];
  for (const match of normalized.matchAll(/(\$\s*)?\b(\d+)(?:\.00)?\b(\s*(?:dollars?|bucks?)\b)?/g)) {
    (match[1] || match[3] ? money : counts).push(Number(match[2]));
  }
  return { money, counts };
}

export function toolsForTurn(canRequest, hints) {
  return [...definitions.values()].map(d => d.tool)
    .filter(t => canRequest || t.function.name !== "requestEmployeeConfirmation")
    .map(tool => {
      if (!hints || !["checkInventory","getPricing"].includes(tool.function.name)) return tool;
      const fn = tool.function;
      const properties = { ...fn.parameters.properties };
      const required = [...fn.parameters.required];
      if (!hints.money.length) delete properties.dollarAmount;
      if (!hints.counts.length) delete properties.quantity;
      if (properties.quantity && !properties.dollarAmount) required.push("quantity");
      if (properties.dollarAmount && !properties.quantity) required.push("dollarAmount");
      return {type:"function", function:{ ...fn, parameters:{...fn.parameters, properties, required} }};
    });
}

export function parseCall(call) {
  const name = call?.function?.name;
  const schema = definitions.get(name)?.schema;
  const parsed = schema?.safeParse(call?.function?.arguments);
  if (!parsed?.success) return null;
  return { name, args: parsed.data };
}

export async function readTool({ name, args }, { now, db, env }) {
  if (name === "checkInventory" && !liveCounterEnabled(env)) return {fact:counterPausedReply};
  const actions = {
    getBusinessHours: { type: "GET_HOURS", day: args.day ?? "today" },
    getMenu: { type: "GET_MENU" },
    getPricing: { type: "GET_PRICING", ...args },
    explainPrepayment: { type: "EXPLAIN_PREPAYMENT" },
    checkInventory: { type: "CHECK_STOCK", items: [args] },
  };
  if (name === "checkInventory" && !args.quantity) {
    return { fact: "About how many " + flavorNoun(args.flavor) + " were you looking for?", missing: args.flavor };
  }
  // Never pass a call ID to a read. Only the separate confirmation tool may write.
  const result = await executeAction(actions[name], now, db, null);
  if (result.type === "GET_MENU") return { fact: formatMenuAnswer(result.data) };
  if (result.type === "EXPLAIN_PREPAYMENT") return { fact: result.data.requiresPrepayment
    ? HOLD_LINE
    : "I can't hold them myself — the shop can sort that out with you directly." };
  if (result.data?.requiresEmployee) return { pending: args, fact: "I need a fresh count for " + args.flavor + "." };
  const fact = generateConversationResponse({ results: [result], clarifications: [] });
  return { fact: fact || ERROR_LINE, success: result.success };
}

export async function requestStaff(context, pending) {
  if (!liveCounterEnabled(context.env) || !context.db || !context.callId || !pending.length) throw new Error("No pending check");
  return enqueueRequest(context.db, {
    callId: context.callId, items: pending, now: context.now.getTime(),
  });
}
