import {evaluatePickup, evaluateArrival} from "../../business/pickup.mjs";
import {BUSINESS_RULES} from "../../business/menu.mjs";

const RESERVATION_REMINDERS = [
  "By the way, if you'd like me to hold some for you, you'd need to pay over the phone.",

  "Oh, and if you'd like some set aside, I can only hold them with payment over the phone.",

  "Just a heads-up, I'd need payment over the phone to hold any cookies for you."
];

const ARRIVAL_QUESTIONS = [
  "What time were you planning to come by?",
  "About what time do you think you'll be here?",
  "When were you thinking of stopping by?",
  "How far away are you?"
];

function selectRandom(options) {
  return options[
    Math.floor(Math.random() * options.length)
  ];
}

export function generatePickupResponse({
  conversation,
  now = new Date(),
  hasAvailability = false,
  closingAlreadyMentioned = false
}) {
  if (!hasAvailability) {
    return "";
  }

  const policy = evaluatePickup(now);

  if (!policy.isOpen) {
    return "";
  }

  const memory = conversation.pickup;

  const responses = [];

  const shouldAskArrival =
    policy.askArrivalTime &&
    !memory.awaitingArrivalTime &&
    memory.arrivalStatus === null;

  const shouldExplainReservation =
    BUSINESS_RULES.requiresPrepaymentForHold &&
    !memory.reservationPolicyExplained;

  if (shouldAskArrival) {
    if (
      !memory.closingWarningGiven &&
      !closingAlreadyMentioned
    ) {
      const hour =
        policy.closingHour % 12 || 12;

      const period =
        policy.closingHour >= 12 ? "PM" : "AM";

      responses.push(
        `The bakery closes at ${hour} ${period} today.`
      );
    }

    memory.closingWarningGiven = true;

    if (policy.urgent && shouldExplainReservation) {
      responses.push(
        selectRandom(RESERVATION_REMINDERS)
      );

      memory.reservationPolicyExplained = true;
    }

    responses.push(
      selectRandom(ARRIVAL_QUESTIONS)
    );

    memory.awaitingArrivalTime = true;
    conversation.focus = "ARRIVAL";

  } else if (
    shouldExplainReservation &&
    !memory.awaitingArrivalTime
  ) {
    responses.push(
      selectRandom(RESERVATION_REMINDERS)
    );

    memory.reservationPolicyExplained = true;
  }

  return responses.join(" ");
}


export function generateArrivalResponse({
  arrival,
  conversation,
  now = new Date()
}) {
  const memory = conversation.pickup;
  conversation.focus = "ARRIVAL";

  const pickup = evaluatePickup(now);

  const responses = [];

  if (!pickup.isOpen) {
    memory.awaitingArrivalTime = false;

    return pickup.isOpen === false
      ? "Unfortunately, the bakery is closed right now."
      : "I couldn't confirm today's hours.";
  }

  if (arrival.type === "CLARIFY_TIME") {
    return "Sorry, what time were you planning to come by?";
  }

  const evaluation =
    arrival.type === "ARRIVAL"
      ? evaluateArrival(arrival.minutes, now)
      : { status: "UNCERTAIN" };

  memory.arrivalMinutes = arrival.minutes;

  memory.arrivalStatus = evaluation.status;

  memory.awaitingArrivalTime = false;

  const hour = pickup.closingHour % 12 || 12;

  const period =
    pickup.closingHour >= 12 ? "PM" : "AM";

      switch (evaluation.status) {
    case "ON_TIME":

      if (arrival.minutes === 0) {
        responses.push(
          "Oh, perfect! I'll let you head on over."
        );
      } else {
        responses.push(
          "That should give you enough time to get here!"
        );
      }

      break;

    case "CUTTING_CLOSE":

      responses.push(
        `That's cutting it a little close. The bakery closes at ${hour} ${period}, so I'd head over as soon as you can.`
      );

      break;

    case "AFTER_CLOSING":

      memory.awaitingArrivalTime = true;

      responses.push(
        `Unfortunately, the bakery closes at ${hour} ${period}. Would you be able to come a little earlier?`
      );

      break;

    case "UNCERTAIN":

      responses.push(
        `No worries! Just keep in mind the bakery closes at ${hour} ${period} today.`
      );

      break;

    default:

      memory.awaitingArrivalTime = true;

      return "About what time do you think you'll be here?";
  }

    const shouldMentionReservation =
    BUSINESS_RULES.requiresPrepaymentForHold &&
    !memory.reservationPolicyExplained &&
    arrival.minutes !== 0 &&
    evaluation.status !== "AFTER_CLOSING";

  if (shouldMentionReservation) {
    responses.push(
      selectRandom(RESERVATION_REMINDERS)
    );

    memory.reservationPolicyExplained = true;
  }

  return responses.join(" ");
}


