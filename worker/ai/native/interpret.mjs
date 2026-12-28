import { MENU } from "../../business/menu.mjs";
import { nextAssist, emptySpeech } from "../conversation/recovery.mjs";
import { flavorNoun } from "../conversation/phrases.mjs";
import { formatMenuAnswer } from "../conversation/response.mjs";
import { amountHints } from "./tools.mjs";

// Product knowledge only. Abbreviations are derived from names on the menu.
const roots = MENU.filter(name => !name.includes(" with "));
const descriptors = new Map([["sugar", "Snickerdoodles"], ["cinnamon", "Snickerdoodles"]]);
const words = text => text.toLowerCase().match(/[a-z]+/g) ?? [];

export function productReferences(text) {
  const tokens = words(text);
  const found = new Set();
  for (const [i, token] of tokens.entries()) {
    if (descriptors.has(token)) found.add(descriptors.get(token));
    if (token.length < 4 || ["with","chip","butter","white","double"].includes(token)) continue;
    const matches = roots.filter(name => words(name).some(w => w.startsWith(token)));
    if (matches.length === 1) found.add(matches[0]);
    if (matches.length > 1 && matches[0].startsWith("Chocolate") && tokens[i-1] !== "white") found.add(matches[0]);
  }
  if (tokens.includes("macadamia") || /\bwhite chocolate\b/i.test(text)) {
    found.add("Macadamia White Chocolate");
  }
  for (const special of MENU.filter(name => name.includes(" with "))) {
    const [base, nut] = special.split(" with ");
    const match = base.replace(/^Almond /,"");
    if (found.has(match) && tokens.some(t=>t.startsWith(nut.toLowerCase()))) {
      found.delete(match);
      found.add(special);
    }
  }
  return [...found];
}

const qtyPrompt = names => names.length > 1
  ? "About how many of each were you looking for?"
  : "About how many " + flavorNoun(names[0]) + " were you looking for?";

export function prepareTurn(message, conversation) {
  const text = message.toLowerCase().replace(/’/g,"'").trim();
  const state = conversation.dialogue ??= { items: [], awaiting: null };
  const hints = amountHints(text);
  const names = productReferences(text);
  const current = state.items.map(item => item.flavor);
  const reply = response => ({response, hints, names});
  if (conversation.awaitingFullMenu) {
    delete conversation.awaitingFullMenu;
    if (/^(?:yes|yeah|yep|sure|please|go ahead|full list|the full list|all of them|the rest|rest|read (?:it|them|the list))\b/.test(text) ||
        /\bfull list\b/.test(text)) {
      return reply(formatMenuAnswer(MENU, { full: true }));
    }
  }
  if (emptySpeech(text)) return reply(nextAssist(conversation));
  if (/^(?:cancel|start over|never ?mind|forget it)[.! ]*$/.test(text)) {
    state.items = [];
    state.quantity = undefined;
    state.awaiting = null;
    conversation.history = [];
    return reply(nextAssist(conversation));
  }
  if (/\b(?:allerg\w*|gluten|cross.contact|nut.free)\b/.test(text)) {
    return reply("I can’t verify ingredients or cross-contact. Please ask the bakery directly before ordering.");
  }
  if (/\b(?:worth|bucks?|dollars?)\b/.test(text) && !hints.money.length && !hints.counts.length) {
    return reply("How many dollars did you have in mind?");
  }
  if (state.awaiting === "quantity" && /\bnot sure\b/.test(text) && !names.length && !hints.counts.length && !hints.money.length && words(text).length<=4) {
    return {items:state.items.map(i=>({...i,quantity:i.quantity ?? 1})), hints,names,state};
  }
  const otherTopic = /\b(?:price|how much|cost|hours|time|open|close|late|hold|menu|recommend|joke|favorite|flavors|pay|prepay|reserve)\b/.test(text);
  if (!names.length && !hints.counts.length && !hints.money.length &&
      /\b(?:open|close|closing|hours)\b/.test(text) &&
      /\b(?:late|early|till|until|today|now)\b/.test(text) &&
      !/\b(?:tomorrow|yesterday|holiday|christmas|weekend|\w+day|and|price|cookies?)\b/.test(text.replace(/\btoday\b/g,""))) {
    return {hours:true,hints,names,state};
  }
  if (!otherTopic && !names.length && /\bsold out\b/.test(text) && /\b(?:yesterday|last time|drove)\b/.test(text)) {
    return reply("I’m sorry you made the trip and missed out. I can check before you head over. What were you hoping to pick up?");
  }
  if (otherTopic) return { hints, names, state };
  const simple = !/\b(?:not|except|without|instead of|or)\b/.test(text);
  if (simple && /\b(?:choc\w*|chip)\b/.test(text) && /\bnuts?\b/.test(text) &&
      !/\b(?:walnuts?|pecans?)\b/.test(text)) {
    return reply("Did you mean Chocolate Chip with Pecan or Chocolate Chip with Walnut?");
  }
  if (state.awaiting === "confirm" && /^(?:yes|yeah|yep|correct|right|sure|that's right)[,.! ]*$/.test(text)) {
    state.awaiting = "quantity";
    if (state.items.every(i=>i.quantity)) return {items:state.items,hints,names,state};
    return reply(qtyPrompt(current));
  }
  if (state.awaiting === "confirm" && /^(?:no|nope|nah)[,.! ]*$/.test(text)) {
    state.items = []; state.awaiting = null;
    return reply(nextAssist(conversation));
  }
  if (simple && names.length === 1 && /\bcinnamon\b/.test(text) && !/\bsugar|snickerdoodle/.test(text)) {
    state.items = [{flavor:names[0],quantity:hints.counts.length===1?hints.counts[0]:undefined}];
    state.awaiting = "confirm";
    return reply("Do you mean the Snickerdoodles?");
  }
  if (simple && !names.length && /\bcookies?\b/.test(text) &&
      /\b(?:left|got|have|available|stock|remaining)\b/.test(text) &&
      !/\b(?:they|those|these|them|other|more)\b/.test(text)) {
    state.awaiting = "flavor";
    state.items = [];
    state.quantity = hints.counts.length===1 ? hints.counts[0] : undefined;
    return reply("Which cookies would you like me to check?");
  }
  if (state.awaiting === "flavor" && simple && names.length && !hints.money.length && !hints.counts.length) {
    const quantity = names.length === 1 ? state.quantity : undefined;
    state.items = names.map(flavor=>({flavor,quantity}));
    state.quantity = undefined;
    state.awaiting = "quantity";
    if (!quantity) return reply(qtyPrompt(names));
    return {items:state.items,hints,names,state};
  }
  if (simple && names.length && !hints.money.length && !hints.counts.length &&
      !/\b(?:why|when|where|ingredients?|like|love|hate|bought|yesterday|allergic|taste|sold out)\b/.test(text) &&
      (words(text).length <= 2 || /\b(?:left|have|got|stock|available|remaining|grab|want|need|get)\b/.test(text))) {
    rememberItems(state, names.map(flavor=>({flavor})));
    return reply(qtyPrompt(names));
  }
  if (!names.length && !hints.money.length && current.length && simple &&
      !/\b(?:minutes?|hours?|miles?|days?|people|kids|bags?|boxes)\b/.test(text)) {
    const each = /\b(?:each|apiece)\b/.test(text);
    const revision = /\b(?:actually|instead|make (?:it|that)|change|double|half)\b/.test(text);
    const any = state.awaiting === "quantity" && /\b(?:just checking|whatever|any at all|just curious|doesn't matter)\b/.test(text);
    const selected = /\b(?:first|former)\b/.test(text) ? 0 :
      /\b(?:second|latter)\b/.test(text) ? 1 : /\blast\b/.test(text) ? current.length-1 : -1;
    if (state.awaiting === "quantity" || revision || selected >= 0) {
      const unresolved = state.items.filter(item=>item.quantity==null);
      const target = selected >= 0 ? [state.items[selected]].filter(Boolean) :
        revision || !unresolved.length ? state.items : unresolved;
      if (any) return {items:target.map(i=>({...i,quantity:1})), hints,names,state,any:true};
      let quantity = hints.counts.length === 1 ? hints.counts[0] : each ? state.quantity : null;
      if (!quantity && target.length===1 && target[0].quantity) {
        if (/\bdouble\b/.test(text)) quantity=target[0].quantity*2;
        if (/\bhalf\b/.test(text)) quantity=target[0].quantity/2;
      }
      if (quantity && (revision || selected>=0 || each || words(text).length<=4)) {
        if (target.length>1 && !each) {
          state.quantity = quantity;
          return reply("Is that for each flavor, or for one of them?");
        }
        if (!Number.isInteger(quantity) || quantity<1 || quantity>999) return reply("About how many cookies should I check for?");
        if (!target.length) return reply(nextAssist(conversation));
        const items = state.items.map(item=>target.includes(item) ? {...item,quantity} : item);
        const missing = items.filter(i=>!i.quantity);
        if (missing.length) {
          rememberItems(state,items);
          return reply(qtyPrompt(missing.map(i=>i.flavor)));
        }
        return {items,hints,names,state};
      }
    }
  }
  return {hints,names,state};
}

export function rememberItems(state, items) {
  state.items = items.map(({flavor,quantity})=>({flavor,quantity}));
  state.awaiting = items.some(i=>!i.quantity) ? "quantity" : null;
  state.quantity = undefined;
}

export function turnContext(turn) {
  const {state,names} = turn;
  return JSON.stringify({
    possibleMenuMatches:names, previousItems:state.items, waitingFor:state.awaiting,
  });
}
