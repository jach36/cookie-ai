import {
  BUSINESS_RULES
} from "./menu.mjs";

import {
  getBusinessStatus
} from "./hours.mjs";

export function evaluatePickup(now = new Date()) {
  const business = getBusinessStatus(now);

  const remaining = business.minutesUntilClosing;

  if (!business.isOpen || remaining == null) {
    return {
      isOpen: business.isOpen,
      askArrivalTime: false,
      urgent: false,
      minutesUntilClosing: remaining,
      closingHour: business.closingHour ?? null
    };
  }

  return {
    isOpen: true,

    askArrivalTime:
      remaining <= BUSINESS_RULES.pickupInquiryMinutes,

    urgent:
      remaining <= BUSINESS_RULES.closingWarningMinutes,

    minutesUntilClosing: remaining,

    closingHour: business.closingHour
  };
}

export function evaluateArrival(
  arrivalMinutes,
  now = new Date()
) {
  const pickup = evaluatePickup(now);

  if (!pickup.isOpen) {
    return {
      status: "UNAVAILABLE"
    };
  }

  if (
    !Number.isFinite(arrivalMinutes) ||
    arrivalMinutes < 0
  ) {
    return {
      status: "UNKNOWN"
    };
  }

  const buffer =
    pickup.minutesUntilClosing - arrivalMinutes;

  if (buffer <= 0) {
    return {
      status: "AFTER_CLOSING",
      buffer
    };
  }

  if (
    buffer <= BUSINESS_RULES.lateArrivalBufferMinutes
  ) {
    return {
      status: "CUTTING_CLOSE",
      buffer
    };
  }

  return {
    status: "ON_TIME",
    buffer
  };
}

