import { counterPausedReply } from "../../inventory/live-counter.mjs";
import { nextAssist } from "./recovery.mjs";
import {
  PHRASES,
  selectPhrase,
  formatPhrase,
  formatGroupedTime,
  flavorNoun,
} from "./phrases.mjs";

import {
  groupInventoryByTime,
  formatInventoryList,
  formatFlavor,
} from "./grouping.mjs";

export const HOLD_LINE =
  "I can't hold them myself, but if you prepay online I can text you " +
  "the link — no card details over the phone.";

export const ERROR_LINE =
  "Sorry, I don't have that one — want me to connect you to the shop?";

// Reading all eleven flavors at a caller is a wall of words. Lead with
// the classics and let them ask for the rest.
export const MENU_CHUNK =
  "We've got the classics — Snickerdoodles, chocolate chip, oatmeal " +
  "raisin, peanut butter, butter crunch — plus a few pecan and walnut " +
  "ones. Want the full list, or is there a flavor you're after?";

export function formatMenuAnswer(flavors, { full = false } = {}) {
  if (!flavors?.length) return ERROR_LINE;
  if (!full && flavors.length > 6) return MENU_CHUNK;
  return "Sure — we've got " +
    new Intl.ListFormat("en").format(flavors) + ".";
}

// Join the parts of a multi-intent answer with a connective instead of
// stacking bare sentences: "...till 7 tonight. And which flavor...?"
export function joinResponses(parts) {
  const responses = parts.filter(Boolean);
  if (responses.length <= 1) return responses.join(" ");

  return responses.map((part, index) => {
    if (index === 0 || /^Thanks for calling/.test(part)) return part;
    // Interjections already carry their own transition.
    if (/^(?:Yep|Sure|No problem|Got it|Sorry|I've|Let me)\b/.test(part)) return part;
    const isLast = index === responses.length - 1 ||
      /^Thanks for calling/.test(responses[index + 1]);
    const connective = isLast && part.includes("?") ? "And " : "Also, ";
    const lowered = /^I(?:\b|')/.test(part)
      ? part
      : part.charAt(0).toLowerCase() + part.slice(1);
    return connective + lowered;
  }).join(" ");
}

const HOUR_WORDS = [
  "midnight", "one", "two", "three", "four", "five", "six", "seven",
  "eight", "nine", "ten", "eleven", "noon",
];

function hourWord(hour) {
  if (hour === 12) return "noon";
  if (hour === 0) return "midnight";
  return HOUR_WORDS[hour % 12] ?? String(hour);
}

function hourDigit(hour) {
  return String(hour % 12 || 12);
}

function generateScheduledHoursResponse(data) {
  // "Tomorrow we're open ten to seven" / "Saturday we're open ten to
  // seven." Keep the full date label only for past days, where the
  // weekday alone would be ambiguous.
  const label = data.isPast
    ? data.label
    : /^Tomorrow\b/.test(data.label ?? "")
      ? "Tomorrow"
      : data.day ?? data.label;

  if (data.status === "HOLIDAY_UNCONFIRMED") {
    return data.holiday
      ? `I don't have our ${data.holiday} hours confirmed yet.`
      : "I don't have our holiday hours confirmed yet.";
  }

  if (data.status === "CLOSED") {
    return data.holiday
      ? `${label}, we're closed for ${data.holiday}.`
      : `${label}, we're closed.`;
  }

  const opening = hourWord(data.openingHour);
  const closing = hourWord(data.closingHour);
  const verb = data.isPast ? "were" : "are";

  return `${label} we${verb === "were" ? " were" : "'re"} open ${opening} to ${closing}.`;
}

function generateHoursResponse(data) {
  if (data.status === "REGULAR_HOURS") {
    return "We're open ten to seven Monday through Saturday, and noon to five on Sunday.";
  }

  if (data.status === "WEEKEND") {
    const [saturday, sunday] = data.days;

    return (
      `This weekend: ${generateScheduledHoursResponse(saturday)} ` +
      generateScheduledHoursResponse(sunday)
    );
  }

  if (!data.isToday) {
    return generateScheduledHoursResponse(data);
  }

  if (data.status === "HOLIDAY_UNCONFIRMED") {
    return data.holiday
      ? `I don't have our ${data.holiday} hours confirmed yet.`
      : "I don't have our holiday hours confirmed yet.";
  }

  if (data.status === "CLOSED" && data.holiday && data.openingHour == null) {
    return `We're closed today for ${data.holiday}.`;
  }

  const opening = hourWord(data.openingHour);
  const closing = hourWord(data.closingHour);
  const closingDigit = hourDigit(data.closingHour);
  const tonight = data.closingHour >= 18 ? "tonight" : "today";

  switch (data.status) {
    case "OPENING_SOON":
        return `We open at ${opening} today, and close at ${closing}.`;

    case "OPEN":
        return `Yep, we're open till ${closingDigit} ${tonight}.`;

    case "CLOSING_SOON":
        return `Yep, we're still open, but we close at ${closingDigit} ${tonight} — I'd head over soon if you're coming.`;

    case "CLOSED": {
        if (data.beforeOpening) {
          return `We're not open yet — we open at ${opening} today and close at ${closing}.`;
        }

        const tomorrow =
          data.nextDay?.status === "SCHEDULED"
            ? ` We open again tomorrow at ${hourWord(data.nextDay.openingHour)}.`
            : "";

        return `We're closed for today — we were open ${opening} to ${closing}.${tomorrow}`;
    }

    default:
        return ERROR_LINE;
  }
}

function clarificationPhrase(phrases, conversation, values) {
  const phrase = selectPhrase(
    phrases,
    conversation?.lastClarification ?? ""
  );
  const formatted = formatPhrase(phrase, values);
  if (conversation) conversation.lastClarification = phrase;
  return formatted;
}

function generateClarificationResponse(clarification, conversation) {
  const { type, flavor } = clarification;

  switch (type) {
    case "ASK_FLAVOR":
      return clarificationPhrase(
        PHRASES.clarification.flavor, conversation);

    case "ASK_QUANTITY":
      return clarificationPhrase(
        PHRASES.clarification.quantityFlavor,
        conversation,
        { flavor: flavorNoun(flavor) });

    case "UNKNOWN_FLAVOR":
      return clarificationPhrase(
        PHRASES.clarification.unknownFlavor, conversation);

    case "INVALID_QUANTITY":
      return "About how many cookies were you thinking?";

    case "INVALID_PACKAGE_PRICE":
      return "Regular cookies come in five-dollar steps, from five to fifty dollars. What size did you have in mind?";

    case "CLARIFY_QUANTITY_OR_PRICE":
      return "Want me to check by the number of cookies, or by the dollar amount?";

    case "CLARIFY_REQUEST":
    default:
      return nextAssist(conversation);
  }
}

function generatePricingResponse(data) {
  if (data.pricing) {
    const { priceIncrement, cookiesPerIncrement } = data.pricing;

    return `${cookiesPerIncrement} regular cookies run $${priceIncrement}. Specialty flavors may cost a little more.`;
  }

  const { price, quantity, requestedQuantity } = data;

  if (requestedQuantity && requestedQuantity !== quantity) {
    return `The smallest pack that covers that is ${quantity} cookies for $${price}.`;
  }

  return `$${price} gets you ${quantity} regular cookies.`;
}

function generateInventoryResponse(result, previousStock, conversation) {
  if (!result.success) {
    if (result.data?.status) {
      return generateHoursResponse(result.data);
    }

    return ERROR_LINE;
  }

  const {
    results,
    requiresEmployee,
    closingSoon,
    minutesUntilClosing,
  } = result.data;

  const responses = [];

  const available = results.filter(
    item => item.status === "RECENTLY_AVAILABLE"
  );

  const soldOut = results.filter(
    item => item.status === "RECENTLY_SOLD_OUT"
  );

  const groups = groupInventoryByTime(available);

  for (const group of groups) {
    const phrase = selectPhrase(
      PHRASES.inventory.available,
      conversation ? conversation.lastPhrase ?? "" : undefined
    );
    if (conversation) conversation.lastPhrase = phrase;

    responses.push(
      formatPhrase(phrase, {
        time: formatGroupedTime(group.items),
        items: formatInventoryList(group.items),
      })
    );
  }

  if (soldOut.length > 0) {
    const flavors = soldOut.map(
      item => formatFlavor(item.flavor)
    );

    const formatter = new Intl.ListFormat("en-US", {
      style: "long",
      type: "conjunction",
    });

    const phrase = selectPhrase(
      PHRASES.inventory.soldOut,
      conversation ? conversation.lastPhrase ?? "" : undefined
    );
    if (conversation) conversation.lastPhrase = phrase;

    responses.push(
      formatPhrase(phrase, {
        time: formatGroupedTime(soldOut),
        items: `the ${formatter.format(flavors)}`,
      })
    );
  }

  if (requiresEmployee) {
    const items = result.data.items ?? [];
    const before = previousStock[0];
    const after = items[0];
    const changed = previousStock.length === 1 && items.length === 1 &&
      before.quantity && after.quantity && before.quantity !== after.quantity &&
      before.flavor === after.flavor;
    if (!result.requestId) {
      responses.push("I'd need to double-check that with the shop.");
    } else if (changed) {
      responses.push(`Got it, ${after.quantity} instead. Let me check.`);
    } else {
      responses.push("Let me check with the shop — one moment.");
    }
  }

  if (closingSoon) {
    if (minutesUntilClosing === 1) {
      responses.push(
        "Just a heads-up, we close in a minute."
      );
    } else {
      const phrase = selectPhrase(PHRASES.closingSoon);

      responses.push(
        formatPhrase(phrase, {
          minutes: minutesUntilClosing,
        })
      );
    }
  }

  return responses.join(" ");
}

// The optional conversation carries avoid-last state for clarification
// and recovery lines, plus the full-menu offer. Callers that do not
// pass it get the deterministic first variant of each.
export function generateConversationResponse(
  executed,
  previousStock = [],
  conversation = null
) {
  const responses = [];

  for (const result of executed.results) {
    switch (result.type) {
      case "GET_MENU": {
        const answer = result.success
          ? formatMenuAnswer(result.data)
          : ERROR_LINE;
        if (conversation && answer === MENU_CHUNK) {
          conversation.awaitingFullMenu = true;
        }
        responses.push(answer);
        break;
      }
      case "EXPLAIN_PREPAYMENT":
        responses.push(result.data?.requiresPrepayment
          ? HOLD_LINE
          : "I can't hold them myself — the shop can sort that out with you directly.");
        break;
      case "REQUEST_TRANSFER":
        responses.push("I can't transfer you from this line right now.");
        break;
      case "VERIFY_CUSTOMER":
        responses.push("I can't check a balance from here — want me to connect you to the shop?");
        break;
      case "GENERAL_CONVERSATION":
        responses.push(nextAssist(conversation));
        break;
      case "END_CALL":
        break;
      default:
        responses.push(ERROR_LINE);
        break;
      case "COUNTER_PAUSED":
        responses.push(counterPausedReply);
        break;
      case "CHECK_STOCK":
        responses.push(
            generateInventoryResponse(result, previousStock, conversation)
        );
        break;
      case "GET_HOURS":
        responses.push(
          result.success
            ? generateHoursResponse(result.data)
            : "Which day did you mean — today, tomorrow, or a specific day like Saturday?"
        );
        break;

      case "GET_PRICING":
        if (result.success) {
          responses.push(generatePricingResponse(result.data));
        } else if (
          result.data?.reason === "SPECIALTY_PRICING_UNCONFIRMED"
        ) {
          responses.push(
            "I don't have that specialty price handy — want me to connect you to the shop?"
          );
        } else {
          responses.push(ERROR_LINE);
        }
        break;
    }
  }

  const clarifications = executed.clarifications ?? [];
  // The router waits for all details before sending one batch to staff.
  if (clarifications.length && executed.inventoryRequests?.length &&
      !executed.results.some(r=>r.type==="CHECK_STOCK")) {
    const ready = executed.inventoryRequests.map(i=>[i.quantity, i.flavor].filter(Boolean).join(" "));
    responses.push("I've got " + new Intl.ListFormat("en").format(ready) + " on your list to check.");
  }
  const counts = clarifications.filter(c=>c.type==="ASK_QUANTITY");
  for (const item of clarifications) {
    const question = item.type==="ASK_QUANTITY" && counts.length>1
      ? clarificationPhrase(
          PHRASES.clarification.multipleQuantities, conversation)
      : generateClarificationResponse(item, conversation);
    if (!responses.includes(question)) responses.push(question);
  }
  if (executed.results.some(r=>r.type==="END_CALL")) responses.push("Thanks for calling. Goodbye!");
  return joinResponses(responses) || null;
}
