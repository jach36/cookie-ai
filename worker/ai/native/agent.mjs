import { trimHistory } from "../conversation/memory.mjs";
import { nextAssist, recoverReply } from "../conversation/recovery.mjs";
import { MENU_CHUNK, joinResponses } from "../conversation/response.mjs";
import { prepareTurn, rememberItems, turnContext } from "./interpret.mjs";
import { chat } from "./chat.mjs";
import { toolsForTurn, parseCall, readTool, requestStaff } from "./tools.mjs";
import { createConversation } from "../conversation/memory.mjs";

const system = `You are Cookie, the friendly virtual receptionist at Iverson Cookies. Speak in first person, one or two short sentences. Answer only the question asked; do not list every size, price, channel, or policy possibility — offer the detail or website link instead and let the caller ask for more. Never repeat your previous response word for word.
Understand informal English, local slang and indirect phrasing by their meaning. Use your own friendly voice, without mimicking slang.
If the message is unintelligible, say only "What can I do for you?" Use "I" for yourself and "we" for the bakery. Do not ask about a flavor unless the caller clearly wants inventory.
Greet people warmly. Acknowledge disappointment before offering help. Politely redirect unrelated topics to the bakery. Don't force a sale.
Use the current turn's menu matches as hints, not as a request. Resolve short references, changes and quantities against previous items. If the topic changes, answer the new question without repeating earlier actions.
Chat naturally for small talk. Use tools for ALL bakery facts. Never guess availability, hours or prices.
Use every needed tool for compound questions. Map sugar cookies to Snickerdoodles. Ask if a flavor is ambiguous.
Never invent a quantity. Ask how many if missing. Resolve short replies using the previous exchange.
When a fresh count is required, call requestEmployeeConfirmation once if offered.
After tools, repeat each verified fact verbatim in a natural reply. Never repeat a tool call.
You cannot reserve, take payments, transfer, or advise on allergens. Never solicit personal details.`;

// Recovery line rotates per conversation; see recovery.mjs.
const needCount = "About how many cookies should I check for?";
const maxRounds = 3;
const maxCalls = 10;

// A model may arrange verified sentences, but cannot modify facts or add promises.
function grounded(draft, facts) {
  if (!facts.length) return null;
  let rest = draft;
  for (const fact of facts) {
    if (!rest.includes(fact)) return joinResponses(facts);
    rest = rest.replace(fact, "");
  }
  return /^(?:\s|sure[!,.]|of course[!,.]|absolutely[!,.]|and\b|also[,:]?)*$/i.test(rest) ?
    draft : joinResponses(facts);
}

function conversational(text, conversation) {
  if (!text || /[\d$£]|tool_call|\b(?:we(?:'ll| will) have|i(?:'ll| will) (?:hold|reserve|set aside)|sold out|stock|available|opens?|clos(?:e|ed|es|ing)|hours|dollars?|paid|payment|reserved?|ordered|on hold|transferred|allergen|safe to eat|left in|confirmed)\b/i.test(text)) return nextAssist(conversation);
  return recoverReply(text, conversation);
}

function transcript(conversation, message) {
  const messages = [{ role: "system", content: system }];
  for (const {customer, assistant} of conversation.history) {
    messages.push({role:"user", content:customer});
    if (assistant) messages.push({role:"assistant", content:assistant});
  }
  messages.push({role:"user", content:message});
  return messages;
}

export async function runAgent(message, {
  conversation = createConversation(), db = null, now = new Date(),
  env, complete = chat, model, baseUrl, timeoutMs = 32000,
} = {}) {
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const turn = prepareTurn(message, conversation);
  const hints = turn.hints;
  const context = { db, now, env, callId: conversation.callId };
  const trace = [], facts = [], pending = new Map(), seen = new Set(), counts = new Map();
  const pendingFacts = new Set();
  let attempted = 0;
  let missingQuantity = false;
  let requestId = null;
  const clarify = () => nextAssist(conversation);
  const failure = clarify;
  const finish = (response, source = "NATIVE") => {
    if (response?.includes(MENU_CHUNK)) conversation.awaitingFullMenu = true;
    conversation.history.push({ customer:message, assistant:response, timestamp:now.getTime() });
    trimHistory(conversation);
    conversation.lastResponse = response;
    const milliseconds = Math.round(performance.now() - started);
    return {
      response, source, trace, latency: { milliseconds, seconds:milliseconds/1000 },
      executed: { results:requestId ? [{type:"CHECK_STOCK",requestId,success:true}] : [] },
    };
  };
  if (turn.response) return finish(turn.response, "CONTEXT");
  if (turn.hours) {
    const call = {name:"getBusinessHours",args:{}};
    trace.push(call);
    return finish((await readTool(call,context)).fact);
  }
  const messages = transcript(conversation, message);
  messages[0].content += "\nContext for this turn: " + turnContext(turn);
  const inventory = [];
  if (turn.items) hints.counts = turn.items.map(i => i.quantity);
  const fallback = () => finish(joinResponses(facts) || failure(), "NATIVE_FALLBACK");
  const options = { signal, model, baseUrl };
  try {
    for (let round=0; round<maxRounds; round++) {
      const allowStaff = Boolean(db && context.callId && pending.size && !missingQuantity);
      const assistant = turn.items && allowStaff ? {
        role:"assistant", content:"",
        tool_calls:[{function:{name:"requestEmployeeConfirmation",arguments:{}}}],
      } : round === 0 && turn.items ? {
        role:"assistant", content:"",
        tool_calls:turn.items.map(args => ({function:{name:"checkInventory",arguments:args}})),
      } : await complete(messages, toolsForTurn(allowStaff, hints), options);
      const calls = assistant.tool_calls ?? [];
      if (!calls.length) {
        return finish(grounded(assistant.content.trim(), facts) || conversational(assistant.content.trim(), conversation));
      }
      attempted += calls.length;
      if (attempted > maxCalls) return fallback();
      const batch = calls.map(parseCall);
      if (batch.some(c => !c)) {
        if (round === 0 && calls.every(c => typeof c?.function?.name === "string" &&
            toolsForTurn(false).some(t => t.function.name === c.function.name))) {
          messages.push(assistant);
          for (const call of calls) messages.push({role:"tool",tool_name:call.function.name,
            content:"Batch rejected. Use only declared fields. Supply dollarAmount OR quantity, never both. Reissue all requested checks."});
          continue;
        }
        return facts.length ? fallback() : finish(clarify(), "NATIVE_FALLBACK");
      }
      const unique = [], uniqueCalls = [];
      for (const [index, call] of batch.entries()) {
        const { quantity, dollarAmount } = call.args;
        if ((quantity != null && !hints.counts.includes(quantity)) ||
            (dollarAmount != null && !hints.money.includes(dollarAmount))) return finish(clarify(), "NATIVE_FALLBACK");
        if (call.name === "getPricing" && hints.money.length && !hints.counts.length && dollarAmount == null) {
          return finish("Which dollar amount should I price?", "NATIVE_FALLBACK");
        }
        const key = JSON.stringify(call);
        if (seen.has(key)) continue;
        seen.add(key);
        if (call.name === "checkInventory") {
          const { flavor, quantity } = call.args;
          const known = Boolean(turn.items) || turn.names.includes(flavor) || (/\b(?:these|those|them|that|same|it)\b/i.test(message) &&
            turn.state.items.some(i => i.flavor === flavor));
          if (!known) {
            if (!/\b(?:cookies?|ones?|those|flavou?rs?|got|have|want|looking|check|get|grab)\b/i.test(message)) return finish(clarify());
            // Never post a guess to the counter. Confirm semantic inferences first.
            rememberItems(turn.state, [call.args]);
            turn.state.awaiting = "confirm";
            return finish("Do you mean " + flavor + "?");
          }
          if (counts.has(flavor) && counts.get(flavor) !== quantity) return finish(needCount);
          counts.set(flavor, quantity);
        }
        unique.push(call);
        uniqueCalls.push(calls[index]);
      }
      if (!unique.length) return fallback();
      const staff = unique.some(c => c.name === "requestEmployeeConfirmation");
      if (staff && (!allowStaff || unique.length !== 1)) return fallback();
      messages.push({role:"assistant",content:assistant.content,tool_calls:uniqueCalls});
      for (const call of unique) {
        trace.push(call);
        if (call.name === "requestEmployeeConfirmation") {
          signal.throwIfAborted();
          requestId = await requestStaff(context, [...pending.values()]);
          // Never leave a caller waiting on a second inference after dispatch.
          const verified = facts.filter(f => !pendingFacts.has(f));
          return finish(joinResponses([...verified, "I've asked the shop to check — one moment."]));
        }
        const result = await readTool(call, context);
        if (result.pending) {
          pending.set(result.pending.flavor, result.pending);
          pendingFacts.add(result.fact);
        }
        if (call.name === "checkInventory") inventory.push(call.args);
        if (result.missing) missingQuantity = true;
        if (!facts.includes(result.fact)) facts.push(result.fact);
        messages.push({role:"tool",tool_name:call.name,content:JSON.stringify(result)});
      }
      if (inventory.length) rememberItems(turn.state, inventory);
      if (turn.items && (!pending.size || !db || !context.callId)) return finish(joinResponses(facts));
      if (missingQuantity) {
        const missing = inventory.filter(i => !i.quantity);
        if (missing.length > 1) {
          const other = facts.filter(f => !f.startsWith("About how many "));
          return finish(joinResponses([...other, "About how many of each were you looking for?"]));
        }
        return finish(joinResponses(facts));
      }
    }
  } catch {
    // No automatic retry of actions, including a write whose outcome is unknown.
    return fallback();
  }
  return fallback();
}
