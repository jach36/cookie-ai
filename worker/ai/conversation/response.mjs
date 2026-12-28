import { ASSIST } from "./recovery.mjs";
import {
  PHRASES,
  selectPhrase,
  formatPhrase,
  formatGroupedTime,
} from "./phrases.mjs";

import {
  groupInventoryByTime,
  formatInventoryList,
  formatFlavor,
} from "./grouping.mjs";

function formatHour(hour) {
  if (hour === 12) return "noon";
  if (hour === 0) return "midnight";

  const period = hour >= 12 ? "PM" : "AM";

  return `${hour % 12 || 12} ${period}`;
}

function generateScheduledHoursResponse(data) {
  if (data.status === "HOLIDAY_UNCONFIRMED") {
    return data.holiday
      ? `Our ${data.holiday} hours haven't been confirmed yet.`
      : "Our holiday hours haven't been confirmed yet.";
  }

  if (data.status === "CLOSED") {
    return data.holiday
      ? `${data.label}, we're closed for ${data.holiday}.`
      : `${data.label}, we're closed.`;
  }

  const opening = formatHour(data.openingHour);
  const closing = formatHour(data.closingHour);
  const verb = data.isPast ? "were" : "are";

  return `${data.label}, our hours ${verb} ${opening} to ${closing} Eastern.`;
}

function generateHoursResponse(data) {
  if (data.status === "REGULAR_HOURS") {
    return "Regular hours are 10 AM to 8 PM Monday through Saturday, and noon to 6 PM Sunday, Eastern.";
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
      ? `Our ${data.holiday} hours haven't been confirmed yet.`
      : "Our holiday hours haven't been confirmed yet.";
  }

  if (data.status === "CLOSED" && data.holiday && data.openingHour == null) {
    return `We're closed today for ${data.holiday}.`;
  }

  const opening = formatHour(data.openingHour);
  const closing = formatHour(data.closingHour);

  switch (data.status) {
    case "OPENING_SOON":
        return `We open at ${opening} today, and close at ${closing}.`;

    case "OPEN":
        return `We're open right now. We opened at ${opening} today and close at ${closing}.`;

    case "CLOSING_SOON":
        return `We're still open, but we close at ${closing} today. I'd head over soon if you're coming!`;

    case "CLOSED": {
        if (data.beforeOpening) {
          return `We're not open yet. We open at ${opening} today and close at ${closing}.`;
        }

        const tomorrow =
          data.nextDay?.status === "SCHEDULED"
            ? ` We open again tomorrow at ${formatHour(data.nextDay.openingHour)}.`
            : "";

        return `We're closed for today. Today's hours were ${opening} to ${closing}.${tomorrow}`;
    }

    default:
        return "I'm having trouble checking the hours right now.";
  }
}

function generateClarificationResponse(clarification) {
  const { type, flavor } = clarification;

  switch (type) {
    case "ASK_FLAVOR":
      return "Sure! Which flavor were you looking for?";

    case "ASK_QUANTITY":
      return `About how many ${flavor} were you looking for?`;

    case "UNKNOWN_FLAVOR":
      return "I don't recognize that flavor. Would you like me to read the menu?";

    case "INVALID_QUANTITY":
      return "Could you tell me roughly how many cookies you'd like?";

    case "INVALID_PACKAGE_PRICE":
      return "Regular cookies come in five-dollar steps, from five to fifty dollars. What size did you have in mind?";

    case "CLARIFY_QUANTITY_OR_PRICE":
      return "Would you like me to check by the number of cookies or by the dollar amount?";

    case "CLARIFY_REQUEST":
    default:
      return ASSIST;
  }
}

function generatePricingResponse(data) {
  if (data.pricing) {
    const { priceIncrement, cookiesPerIncrement } = data.pricing;

    return `You can get ${cookiesPerIncrement} regular cookies for $${priceIncrement}. Specialty flavors may cost a little more.`;
  }

  const { price, quantity, requestedQuantity } = data;

  if (requestedQuantity && requestedQuantity !== quantity) {
    return `The smallest package that covers that would be ${quantity} cookies for $${price}.`;
  }

  return `For $${price}, you get ${quantity} regular cookies!`;
}

function generateInventoryResponse(result, previousStock) {
  if (!result.success) {
    if (result.data?.status) {
      return generateHoursResponse(result.data);
    }

    return "I'm having trouble checking inventory right now.";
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
      PHRASES.inventory.available
    );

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
      PHRASES.inventory.soldOut
    );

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
      responses.push("I'd need to double-check with the bakery.");
    } else if (changed) {
      responses.push(`Got it, ${after.quantity} instead. Let me check.`);
    } else {
      responses.push("Let me check with the bakery. One moment, please.");
    }
  }

  if (closingSoon) {
    if (minutesUntilClosing === 1) {
      responses.push(
        "Just a heads-up, the bakery closes in a minute."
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

export function generateConversationResponse(executed, previousStock = []) {
  const responses = [];

  for (const result of executed.results) {
    switch (result.type) {
      case "GET_MENU":
        responses.push(result.success && result.data?.length
          ? "The menu includes " + new Intl.ListFormat("en").format(result.data) + "."
          : "I couldn't pull up the menu.");
        break;
      case "EXPLAIN_PREPAYMENT":
        responses.push(result.data?.requiresPrepayment
          ? "The owner can hold them with advance payment by phone. Please don't give me your card details."
          : "Please contact the bakery to arrange a hold.");
        break;
      case "REQUEST_TRANSFER":
        responses.push("I can't transfer this call right now.");
        break;
      case "VERIFY_CUSTOMER":
        responses.push("I can't verify a balance here. Please check with the bakery.");
        break;
      case "GENERAL_CONVERSATION":
        responses.push(ASSIST);
        break;
      case "END_CALL":
        break;
      default:
        responses.push("I couldn't complete that part of your request.");
        break;
      case "CHECK_STOCK":
        responses.push(
            generateInventoryResponse(result, previousStock)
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
            "I'll need to confirm the price for that specialty flavor."
          );
        } else {
          responses.push(
            "I couldn't confirm a price for that package."
          );
        }
        break;
    }
  }

  const clarifications = executed.clarifications ?? [];
  // The router waits for all details before sending one batch to staff.
  if (clarifications.length && executed.inventoryRequests?.length &&
      !executed.results.some(r=>r.type==="CHECK_STOCK")) {
    const ready = executed.inventoryRequests.map(i=>[i.quantity, i.flavor].filter(Boolean).join(" "));
    responses.push("I have " + new Intl.ListFormat("en").format(ready) + " on your list to check.");
  }
  const counts = clarifications.filter(c=>c.type==="ASK_QUANTITY");
  for (const item of clarifications) {
    const question = item.type==="ASK_QUANTITY" && counts.length>1
      ? "About how many of each were you looking for?"
      : generateClarificationResponse(item);
    if (!responses.includes(question)) responses.push(question);
  }
  if (executed.results.some(r=>r.type==="END_CALL")) responses.push("Thanks for calling. Goodbye!");
  return responses.join(" ") || null;
}
