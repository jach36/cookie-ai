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

function generateHoursResponse(data) {
  if (data.status === "HOLIDAY_UNCONFIRMED") {
    return "Our holiday hours haven't been confirmed yet.";
  }

  const opening = formatHour(data.openingHour);
  const closing = formatHour(data.closingHour);

  switch (data.status) {
    case "OPENING_SOON":
        return `The bakery opens soon! Today's hours are ${opening} to ${closing}.`;

    case "OPEN":
        return `The bakery's open right now and closes at ${closing} today!`;

    case "CLOSING_SOON":
        return `The bakery's still open, but it closes at ${closing}. I'd head over soon if you're coming!`;

    case "CLOSED":
        return `The bakery's currently closed. Today's hours are ${opening} to ${closing}.`;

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
      return "I don't recognize that flavor. Would you like to hear what we carry?";

    case "INVALID_QUANTITY":
      return "Could you tell me roughly how many cookies you'd like?";

    case "INVALID_PACKAGE_PRICE":
      return "Our regular packages go up in five-dollar increments, from five to fifty dollars. Which size would you like?";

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

function generateInventoryResponse(result) {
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
    responses.push(
      result.requestId
        ? "I've asked the bakery to check. One moment, please."
        : "I'd need to double-check with the bakery."
    );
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

export function generateConversationResponse(executed) {
  const responses = [];

  for (const result of executed.results) {
    switch (result.type) {
      case "CHECK_STOCK":
        responses.push(
            generateInventoryResponse(result)
        );
        break;
      case "GET_HOURS":
        responses.push(
          result.success
            ? generateHoursResponse(result.data)
            : "I couldn't confirm the hours for that day."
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

  const clarifications = executed.clarifications;

  if (clarifications.length > 0) {
    const quantityQuestions = clarifications.filter(
        item => item.type === "ASK_QUANTITY"
    );

    if (quantityQuestions.length > 1) {
        responses.push(
        "About how many of each were you looking for?"
        );
    } else {
        responses.push(
        generateClarificationResponse(clarifications[0])
        );
    }
  }

  return responses.join(" ") || null;
}