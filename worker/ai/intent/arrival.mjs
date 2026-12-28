import {
  amountHints
} from "../native/tools.mjs";

import {
  getEasternTime
} from "../../business/hours.mjs";

export function interpretArrival(
  message,
  now = new Date()
) {
  const text = message
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?,]+$/g, "")
    .trim();

  if (!text) {
    return null;
  }

    if (
    /^(?:i'm |i am )?(?:already )?(?:here|inside|outside|in the mall|inside the mall|at the mall|in the parking lot)$/.test(text)
  ) {
    return {
      type: "ARRIVAL",
      minutes: 0
    };
  }

    if (
    /^(?:i'm |i am )?(?:not sure|unsure|not sure yet|i don't know|no idea|maybe later)$/.test(text)
  ) {
    return {
      type: "UNCERTAIN",
      minutes: null
    };
  }

    if (
    /\b(?:cookies?|minutes? after|leaving|leave|hold|reserve|instead|price|cost|and|or)\b/.test(text)
  ) {
    return null;
  }

  if (/\bhalf (?:an |a )?hour\b/.test(text)) {
    return {
      type: "ARRIVAL",
      minutes: 30
    };
  }

  if (/\b(?:an|one) hour\b/.test(text)) {
    return {
      type: "ARRIVAL",
      minutes: 60
    };
  }

  const duration = text.match(
    /\b(?:in |about |around |roughly )?([a-z]+(?:[- ][a-z]+)?|\d+)\s*(?:minutes?|mins?)\b/
  );

  if (duration) {
    const amounts = amountHints(duration[1]);

    if (
      amounts.counts.length === 1 &&
      amounts.counts[0] >= 0 &&
      amounts.counts[0] <= 1440
    ) {
      return {
        type: "ARRIVAL",
        minutes: amounts.counts[0]
      };
    }
  }

    const clock = text.match(
    /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/
  );

  if (clock) {
    let hour = Number(clock[1]);
    const minute = Number(clock[2]);
    const period = clock[3];

    if (
      hour < 0 ||
      hour > 23 ||
      minute > 59 ||
      (period && (hour < 1 || hour > 12))
    ) {
      return null;
    }

    const current = getEasternTime(now);

    if (period === "pm" && hour < 12) {
      hour += 12;
    }

    if (period === "am" && hour === 12) {
      hour = 0;
    }

    if (
      !period &&
      current.hour >= 12 &&
      hour >= 1 &&
      hour < 12
    ) {
      hour += 12;
    }

    const currentMinutes =
      current.hour * 60 + current.minute;

    const arrivalMinutes =
      hour * 60 + minute;

    const difference =
      arrivalMinutes - currentMinutes;

    if (difference < 0) {
      return {
        type: "CLARIFY_TIME",
        minutes: null
      };
    }

    return {
      type: "ARRIVAL",
      minutes: difference
    };
  }

  return null;
}

