import { BUSINESS_RULES } from "./menu.mjs";

export const TIMEZONE = "America/New_York";

export const BUSINESS_HOURS = {
  Sunday:    { open: 12, close: 18 },
  Monday:    { open: 10, close: 20 },
  Tuesday:   { open: 10, close: 20 },
  Wednesday: { open: 10, close: 20 },
  Thursday:  { open: 10, close: 20 },
  Friday:    { open: 10, close: 20 },
  Saturday:  { open: 10, close: 20 },
};

export const HOLIDAY_OVERRIDES = {
  "2026-12-24": {
    name: "Christmas Eve",
    confirmed: false,
  },

    "2026-12-25": {
    name: "Christmas Day",
    confirmed: false,
  },
    /**
     * Add more holidays that are confirmed 
     */
};

export function getEasternTime(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  );

  return {
    day: parts.weekday,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function getBusinessStatus(now = new Date()) {
  const time = getEasternTime(now);

  const holiday = HOLIDAY_OVERRIDES[time.date];

  if (holiday && !holiday.confirmed) {
    return {
      status: "HOLIDAY_UNCONFIRMED",
      holiday: holiday.name,
      day: time.day,
      isOpen: null,
      closingSoon: false,
      openingSoon: false,
      minutesUntilOpening: null,
      minutesUntilClosing: null,
    };
  }

  if (holiday?.closed) {
    return {
      status: "CLOSED",
      holiday: holiday.name,
      day: time.day,
      isOpen: false,
      closingSoon: false,
      openingSoon: false,
      minutesUntilOpening: null,
      minutesUntilClosing: null,
    };
  }

  const hours = holiday?.hours ?? BUSINESS_HOURS[time.day];

  const currentMinutes = time.hour * 60 + time.minute;

  const openingMinutes = hours.open * 60;
  const closingMinutes = hours.close * 60;

  const isOpen =
    currentMinutes >= openingMinutes &&
    currentMinutes < closingMinutes;

  const minutesUntilClosing =
    closingMinutes - currentMinutes;

  const closingSoon =
    isOpen &&
    minutesUntilClosing <= BUSINESS_RULES.closingWarningMinutes;

  const minutesUntilOpening = 
    openingMinutes - currentMinutes;

  const openingSoon =
    !isOpen && 
    minutesUntilOpening > 0 &&
    minutesUntilOpening <= BUSINESS_RULES.openingAlertMinutes;


  let status = "CLOSED";

    if (openingSoon) {
    status = "OPENING_SOON";
    } else if (closingSoon) {
    status = "CLOSING_SOON";
    } else if (isOpen) {
    status = "OPEN";
    }

  return {
    day: time.day,
    date: time.date,
    isOpen,
    openingHour: hours.open,
    closingHour: hours.close,
    closingSoon,
    openingSoon,

    minutesUntilOpening: openingSoon
        ? minutesUntilOpening
        : null,

    minutesUntilClosing: isOpen
        ? minutesUntilClosing
        : null,

    status,
  };
}