import { MENU } from "../../business/menu.mjs";

// Find the longest menu name first so a pecan flavor isn't counted twice.
function menuMatches(text) {
  const names = [...MENU, "Sugar", "Snickerdoodle", "Choco"].sort((a,b) => b.length - a.length);
  const pattern = new RegExp("\\b(" + names.join("|") + ")\\b", "gi");
  return [...text.replace(/\bcookies?\b/g,"").replace(/\s+/g," ").matchAll(pattern)]
    .map(([name]) => MENU.find(f => f.toLowerCase() === name.toLowerCase()) ??
      (name.toLowerCase() === "choco" ? "Chocolate Chip" : "Snickerdoodles"));
}

const people = /\b(person|human|owner|manager|staff|someone|somebody|employee|representative|operator|agent|team|in charge)\b/;
const contact = /\b(?:(?:can|may|could|might) i (?:please )?(?:chat|talk|speak|get|have)|(?:i(?:'d)? (?:need|want|would like|like) (?:to )?|let me |please )(?:talk|speak)|(?:connect|transfer|pass|get) me|on the (?:phone|line)|speak (?:with|to)|talk to)\b/;

export function wantsTransfer(text) {
  return text.toLowerCase().replace(/’/g,"'").split(/[,;]|\b(?:and|but)\b/).some(clause => {
    if (/\b(?:no|not|never|don'?t|can'?t|won'?t|avoid|without|stop|refuse|cancel|instead of)\b/.test(clause)) return false;
    return /\b(?:transfer me|put me through|connect me to (?:the )?(?:store|bakery))\b/.test(clause) ||
      (people.test(clause) && contact.test(clause) &&
       /\b(?:me|i|please|can|could|may|would|let|want|need)\b/.test(clause)) ||
      /^(?:the |a )?(?:operator|representative|human|manager|agent)(?: please)?[.!? ]*$/.test(clause.trim());
  });
}

// Only bypass inference for one unambiguous topic. Leave corrections, mixed
// questions, prices and uncertain quantity bindings to the model.
// A conjunction can join two independent questions or extend a list of flavors.
// If any clause is uncertain, preserve the whole utterance for Qwen.
export function simpleIntent(message) {
  const parts = message.split(/\s+and\s+/i);
  if (parts.length === 1) return singleTopic(message);
  if (/\b(each|both|they|those|them|instead|actually|correction|except|without|or|not|don't|never|allerg\w*|ingredients?)\b/i.test(message)) return null;
  const intents = [];
  for (const part of parts) {
    let next = singleTopic(part)?.intents[0];
    const prior = intents.at(-1);
    if (!next && prior?.intent === "CHECK_INVENTORY" && prior.quantity == null) {
      const name = part.trim().replace(/[?.!]+$/, "").replace(/\s+cookies?$/i, "");
      const flavor = MENU.find(f => f.toLowerCase() === name.toLowerCase());
      if (flavor) next = { intent: "CHECK_INVENTORY", flavor };
    }
    if (!next || next.intent === "GENERAL") return null;
    intents.push(next);
  }
  return { intents: cleanIntents(intents, message) };
}

function singleTopic(message) {
  const text = message.toLowerCase().replace(/’/g,"'").trim();
  if (/^(?:please )?(?:do not|don't|dont|never) transfer me[.!? ]*$/.test(text)) return {intents:[{intent:"GENERAL"}]};
  if (/\b(and|or|also|plus|but|actually|instead|except|without|not|don't|never|allerg\w*|ingredients?|safe|cancel|order|delivery|address)\b|[;&]|\?\s*\w/.test(text)) return null;
  if (/\b(?:gift card|points?|rewards?)\b/.test(text) && !/\b(?:balance|left|points?)\b/.test(text)) return null;
  const candidates = [];
  const add = (intent, fields={}) => candidates.push({intent,...fields});
  if (wantsTransfer(text)) add("TRANSFER");
  const days = text.match(/\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/g) ?? [];
  if (days.length > 1) return null;

  // Preserve the requested day exactly enough for the hours tool to
  // resolve it: a weekday, a calendar date, a named holiday, or a
  // weekend. Dropping it here is what made future-hours questions
  // fall back to "couldn't confirm".
  const weekday = days[0]?.replace(/s$/,"");
  const weekdayPrefix = text.match(/\b(next|this)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/)?.[1];
  const calendarDate = text.match(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s+\d{4})?\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/)?.[0];
  const namedHoliday = text.match(/\b(?:christmas eve|christmas day|christmas|new year's eve|new years eve|new year's day|new years day|new year|independence day|fourth of july|july fourth)\b/)?.[0];
  const day =
    text.match(/\b(?:next weekend|this weekend|weekend|next week|holiday)\b/)?.[0] ??
    namedHoliday ??
    calendarDate ??
    (weekday
      ? /^(today|tomorrow)$/.test(weekday)
        ? weekday
        : `${weekdayPrefix ? `${weekdayPrefix} ` : ""}${weekday[0].toUpperCase()}${weekday.slice(1)}`
      : null);

  if (/\b(hours|open|opens|opening|close|closes|closing|how late|what time|shut)\b/.test(text)) {
    add("BUSINESS_HOURS", day ? {day} : {});
  }
  if (/\b(menu|flavou?rs|varieties|kinds|types)\b/.test(text)) add("MENU");
  if (/\b(balance|points?|left on|money left)\b/.test(text) && /\b(gift|reward|loyalty|coupon)\b/.test(text)) add("REWARDS_BALANCE");
  if (/\b(hold|set .{1,40} aside|reserve|reservation|prepay)\b/.test(text) && !/\b(on hold|hold on)\b/.test(text)) add("RESERVATION");
  if (/\b(?:bye|goodbye|hang up)\b/.test(text)) add("GOODBYE");
  const flavors = menuMatches(text);
  if (flavors.length > 1 || /\b(pecan|walnut|almond|nut|nuts|mixed|mix)\b/.test(text)) return null;
  const counts = text.match(/\b\d+\b/g) ?? [];
  const price = /\b(price|pricing|cost|(?<!in )charge|how much)\b/.test(text);
  const stock = /\b(left|remaining|in stock|available|availability|sold out|do you have|got any|enough|i need|i want)\b/.test(text);
  if (price || (flavors.length && stock)) {
    if (/\b(?:birthday|years?|minutes?|people|guests?|kids|party|hours?|pm|am|around|before|after|until|by|between|per|box of|bags? of)\b|\d\s*[-:/]\s*\d/.test(text)) return null;
    if (/[$]|\d[.,]\d|\b(dollars?|bucks?|bags|boxes|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|couple|hundred|half)\b|\b\w+teen\b/.test(text)) return null;
    if (counts.length && !/\b\d+\s+(?:cookies?|snickerdoodles?|chocolate|choco|sugar|peanut|oatmeal|butter|double|macadamia)\b/.test(text)) return null;
    if (counts.length > 1 || (counts.length && (+counts[0]<1 || +counts[0]>999 || /\bdozen\b/.test(text)))) return null;
    const fields = {};
    if (flavors.length) fields.flavor = flavors[0];
    if (counts.length) fields.quantity = Number(counts[0]);
    else if (/\bdozen\b/.test(text)) fields.quantity = 12;
    if (price) add("PRICING", fields);
    if (flavors.length && stock) add("CHECK_INVENTORY", fields);
  }
  // Thanksgiving and Easter dates move each year; leave those to the
  // model rather than guessing a date deterministically.
  if (/\b(?:thanksgiving|easter)\b/.test(text)) return null;
  if (!candidates.length && /\b(jokes?|funny|laugh|favorite|favourite|robot|how are you)\b/.test(text) && !stock) add("GENERAL");
  return candidates.length === 1 ? {intents:candidates} : null;
}

// Keep unsupported business questions out of free-form fallback.
function conversationalFallback(message) {
  const text = message.toLowerCase().trim();
  if (menuMatches(text).length || /\d|\$|\b(?:food|nut\w*|allerg\w*|ingredients?|gluten|safe|store|bakery|cookies?|location|address|deliver\w*|hours|closed?|open|orders?|pay\w*|price|cost|manager|transfer|gift|stock|refund|available|left|points?)\b/.test(text)) return "UNKNOWN";
  return /^(?:who|you are|you're|you were|you've|i am|i'm)\s+\w+\s+\w+/.test(text) ? "GENERAL" : "UNKNOWN";
}

export function cleanIntents(items, message) {
  // A model can recite the label list for a short, unrelated utterance.
  // Never execute those invented actions or end the call on that basis.
  if (items.length > message.trim().split(/\s+/).length &&
      new Set(items.map(i => i.intent)).size > 2) return [{intent:conversationalFallback(message)}];
  const unique = new Map();
  for (const item of items) {
  if (
    item.intent === "GOODBYE" &&
    !wantsToEndCall(message)
  ) {
    continue;
  }    
  if (item.intent === "TRANSFER" && !wantsTransfer(message)) continue;
    unique.set(JSON.stringify(item),item);
  }
  const list = [...unique.values()];
  const specific = list.filter(i => !["GENERAL","UNKNOWN"].includes(i.intent));
  return specific.length ? specific : [list.find(i=>i.intent==="GENERAL") ?? {intent:conversationalFallback(message)}];
}

export function validateTaskLabels(labels, message) {
  const text = message.toLowerCase().trim();

  const uniqueLabels = [...new Set(labels)];

  const validated = uniqueLabels.filter(label => {
    switch (label) {
      case "TRANSFER":
        return wantsTransfer(text);

      case "REWARDS_BALANCE":
        return /\b(balance|rewards?|points?|gift cards?|coupons?)\b/i
          .test(text);

      case "RESERVATION":
        return /\b(hold|reserve|reservation|save|aside|prepay|stash)\b/i
          .test(text);

      case "MENU":
        return uniqueLabels.length === 1 ||
          /\b(menu|flavou?rs?|varieties|kinds|types|selection)\b/i
            .test(text);

      case "PRICING":
        return uniqueLabels.length === 1 ||
          /\b(price|pricing|cost|much|worth|dollars?|bucks?|pay|damage)\b|\$/i
            .test(text);

      case "GOODBYE":
        return wantsToEndCall(text);

      default:
        return true;
    }
  });

  return validated.length
    ? validated
    : ["UNKNOWN"];
}

export function wantsToEndCall(message) {
  const text = message.replace(/[.!?,]+/g, " ").replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?,]+$/g, "")
    .trim();

  const negative =
    /\b(don't|do not|dont|never|not|wait|hold on)\b/;

  if (negative.test(text)) {
    return false;
  }

  const ending =
    /^(?:(?:okay|ok|alright|thanks|thank you|well)[,\s]+)*(?:bye|goodbye|bye bye|hang up|you can hang up|that's all|that's it|i'm all set|that's everything|have a good day|take care)$/;

  return ending.test(text);
}
export function customOrderHandoff(message, conversation) {
  const text = message.toLowerCase().replaceAll("’","'").replace(/[^a-z0-9']+/g," ").trim()
    .replace(/^(?:(?:hi|hey|hello|um|uh) )+/, "");
  if (/\b(?:no|nope|not|never|don'?t|isn'?t|wasn'?t|without|instead of|rather than)\b/.test(text)) return false;
  const opening = !conversation.history?.length && !conversation.offer && !conversation.pendingCheckout &&
    /do you have a custom order\?$/i.test(conversation.opening ?? "");
  if (opening && /^(?:yes|yeah|yep|yup|i do|i have one|correct|that'?s right|sure)(?: (?:please|i do|i am|i would|that'?s right|i have one|thanks))*$/.test(text)) return true;
  if (!/\b(?:custom|customized|personalized)(?: cookie| cake| cookie cake)? orders?\b/.test(text)) return false;
  return opening || /\b(?:calling|call|place|make|want|need|my|have|about|regarding|checking)\b/.test(text);
}
