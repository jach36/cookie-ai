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
  "2026-12-31": {
    name: "New Year's Eve",
    confirmed: true,
    hours: { open: 10, close: 18 },
  },
  "2027-01-01": {
    name: "New Year's Day",
    confirmed: true,
    hours: { open: 10, close: 18 },
  },
};

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTH_LOOKUP = Object.fromEntries(
  MONTHS.flatMap((month, index) => [
    [month.toLowerCase(), index],
    [month.slice(0, 3).toLowerCase(), index],
  ])
);

// Named holidays whose hours must be confirmed in HOLIDAY_OVERRIDES
// before Cookie states them. Cookie must not guess holiday hours from
// the regular weekly schedule.
const NAMED_HOLIDAYS = {
  "christmas eve": { name: "Christmas Eve", month: 11, day: 24 },
  "christmas day": { name: "Christmas Day", month: 11, day: 25 },
  "christmas": { name: "Christmas Day", month: 11, day: 25 },
  "new year's eve": { name: "New Year's Eve", month: 11, day: 31 },
  "new years eve": { name: "New Year's Eve", month: 11, day: 31 },
  "new year's day": { name: "New Year's Day", month: 0, day: 1 },
  "new years day": { name: "New Year's Day", month: 0, day: 1 },
  "new year": { name: "New Year's Day", month: 0, day: 1 },
  "independence day": { name: "Independence Day", month: 6, day: 4 },
  "fourth of july": { name: "Independence Day", month: 6, day: 4 },
  "july fourth": { name: "Independence Day", month: 6, day: 4 },
};

function utcDate(year, month, day) {
  const date = new Date(Date.UTC(year, month, day));

  // Reject overflow dates such as February 30.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

function parseISODate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return utcDate(year, month - 1, day);
}

function toISODate(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function daysBetween(from, to) {
  return Math.round((to - from) / 86_400_000);
}

function formatDateLabel(date) {
  return `${WEEKDAYS[date.getUTCDay()]}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function holidayNameForDate(date) {
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const weekday = date.getUTCDay();

  for (const holiday of Object.values(NAMED_HOLIDAYS)) {
    if (holiday.month === month && holiday.day === day) {
      return holiday.name;
    }
  }

  // Thanksgiving: fourth Thursday in November.
  if (month === 10 && weekday === 4 && day >= 22 && day <= 28) {
    return "Thanksgiving";
  }

  // Memorial Day: last Monday in May.
  if (month === 4 && weekday === 1 && day >= 25) {
    return "Memorial Day";
  }

  // Labor Day: first Monday in September.
  if (month === 8 && weekday === 1 && day <= 7) {
    return "Labor Day";
  }

  return null;
}

function scheduleForDate(date, offsetDays) {
  const isoDate = toISODate(date);
  const day = WEEKDAYS[date.getUTCDay()];
  const label =
    offsetDays === 0
      ? "Today"
      : offsetDays === 1
        ? `Tomorrow, ${formatDateLabel(date)}`
        : formatDateLabel(date);

  const base = {
    day,
    date: isoDate,
    label,
    isToday: offsetDays === 0,
    isPast: offsetDays < 0,
    closingSoon: false,
    openingSoon: false,
    minutesUntilOpening: null,
    minutesUntilClosing: null,
  };

  const override = HOLIDAY_OVERRIDES[isoDate];

  if (override && !override.confirmed) {
    return {
      ...base,
      status: "HOLIDAY_UNCONFIRMED",
      holiday: override.name,
      isOpen: null,
      openingHour: null,
      closingHour: null,
    };
  }

  if (override?.closed) {
    return {
      ...base,
      status: "CLOSED",
      holiday: override.name,
      isOpen: false,
      openingHour: null,
      closingHour: null,
    };
  }

  if (!override) {
    const holiday = holidayNameForDate(date);

    if (holiday) {
      return {
        ...base,
        status: "HOLIDAY_UNCONFIRMED",
        holiday,
        isOpen: null,
        openingHour: null,
        closingHour: null,
      };
    }
  }

  const hours = override?.hours ?? BUSINESS_HOURS[day];

  return {
    ...base,
    status: "SCHEDULED",
    holiday: override?.name ?? null,
    isOpen: null,
    openingHour: hours.open,
    closingHour: hours.close,
  };
}

function resolveRequestedDay(requestedDay, easternToday) {
  const today = parseISODate(easternToday.date);
  const currentWeekday = today.getUTCDay();

  const requested = String(requestedDay ?? "today")
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[?.!,]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^on /, "");

  if (
    !requested ||
    ["today", "tonight", "now", "this morning", "this afternoon", "this evening"].includes(requested)
  ) {
    return { offsetDays: 0 };
  }

  if (requested === "tomorrow") {
    return { offsetDays: 1 };
  }

  if (["regular hours", "next week", "every day", "weekdays"].includes(requested)) {
    return { type: "REGULAR_HOURS" };
  }

  if (["weekend", "this weekend", "next weekend"].includes(requested)) {
    let offsetDays = (6 - currentWeekday + 7) % 7;

    // On Sunday, the upcoming Saturday already is next weekend.
    // On Saturday, "next weekend" means the following one.
    if (requested === "next weekend" && currentWeekday !== 0) {
      offsetDays += 7;
    }

    return { type: "WEEKEND", offsetDays };
  }

  const holiday = NAMED_HOLIDAYS[requested];

  if (holiday) {
    let target = utcDate(today.getUTCFullYear(), holiday.month, holiday.day);

    if (target < today) {
      target = utcDate(today.getUTCFullYear() + 1, holiday.month, holiday.day);
    }

    return { offsetDays: daysBetween(today, target) };
  }

  const weekdayMatch = requested.match(
    /^(next|this)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?$/
  );

  if (weekdayMatch) {
    const targetWeekday = WEEKDAYS.findIndex(
      day => day.toLowerCase() === weekdayMatch[2]
    );
    let offsetDays = (targetWeekday - currentWeekday + 7) % 7;

    // "Saturday" on a Saturday means today; "next Saturday" means
    // the Saturday a week from today.
    if (weekdayMatch[1] === "next" && offsetDays === 0) {
      offsetDays = 7;
    }

    return { offsetDays };
  }

  const monthNames = Object.keys(MONTH_LOOKUP).join("|");
  const monthDayMatch = requested.match(
    new RegExp(`^(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{4}))?$`)
  );
  const dayMonthMatch = requested.match(
    new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:\\s+(\\d{4}))?$`)
  );
  const numericMatch = requested.match(
    /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/
  );

  let month;
  let day;
  let year;

  if (monthDayMatch) {
    month = MONTH_LOOKUP[monthDayMatch[1]];
    day = Number(monthDayMatch[2]);
    year = monthDayMatch[3] ? Number(monthDayMatch[3]) : null;
  } else if (dayMonthMatch) {
    day = Number(dayMonthMatch[1]);
    month = MONTH_LOOKUP[dayMonthMatch[2]];
    year = dayMonthMatch[3] ? Number(dayMonthMatch[3]) : null;
  } else if (numericMatch) {
    month = Number(numericMatch[1]) - 1;
    day = Number(numericMatch[2]);
    year = numericMatch[3]
      ? Number(numericMatch[3]) < 100
        ? 2000 + Number(numericMatch[3])
        : Number(numericMatch[3])
      : null;
  } else {
    return null;
  }

  let target = utcDate(year ?? today.getUTCFullYear(), month, day);

  if (!target) {
    return null;
  }

  // "December 28" asked after that date means next year's December 28.
  if (!year && target < today) {
    target = utcDate(today.getUTCFullYear() + 1, month, day);
  }

  return { offsetDays: daysBetween(today, target) };
}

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
      date: time.date,
      isOpen: null,
      openingHour: null,
      closingHour: null,
      beforeOpening: false,
      afterClosing: false,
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
      date: time.date,
      isOpen: false,
      openingHour: null,
      closingHour: null,
      beforeOpening: false,
      afterClosing: false,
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
    beforeOpening: currentMinutes < openingMinutes,
    afterClosing: currentMinutes >= closingMinutes,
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
/**
 * Hours for a requested day: "today", "tomorrow", a weekday name
 * ("Saturday", "next Saturday"), a calendar date ("December 28",
 * "12/28"), a named holiday ("Christmas Day"), "this weekend", or
 * "next week" / regular hours.
 *
 * Returns null only when the requested day cannot be understood, so
 * callers can ask which day was meant instead of claiming the hours
 * could not be confirmed.
 */
export function getBusinessHours(requestedDay = "today", now = new Date()) {
  const easternToday = getEasternTime(now);
  const today = parseISODate(easternToday.date);
  const resolved = resolveRequestedDay(requestedDay, easternToday);

  if (!resolved) {
    return null;
  }

  if (resolved.type === "REGULAR_HOURS") {
    return {
      status: "REGULAR_HOURS",
      label: "Regular hours",
      requestedDay,
      isToday: false,
    };
  }

  if (resolved.type === "WEEKEND") {
    const saturday = addDays(today, resolved.offsetDays);
    const sunday = addDays(saturday, 1);

    return {
      status: "WEEKEND",
      label: "This weekend",
      requestedDay,
      isToday: false,
      days: [
        scheduleForDate(saturday, resolved.offsetDays),
        scheduleForDate(sunday, resolved.offsetDays + 1),
      ],
    };
  }

  const { offsetDays } = resolved;

  if (offsetDays === 0) {
    return {
      ...getBusinessStatus(now),
      label: "Today",
      requestedDay,
      isToday: true,
      isPast: false,
      // Lets Cookie answer "when do you open?" after closing time
      // with tomorrow's opening instead of only today's hours.
      nextDay: scheduleForDate(addDays(today, 1), 1),
    };
  }

  return {
    ...scheduleForDate(addDays(today, offsetDays), offsetDays),
    requestedDay,
  };
}

function formatHour(hour) {
  if (hour === 12) return "12 PM";
  if (hour === 0) return "12 AM";
  return `${hour % 12} ${hour >= 12 ? "PM" : "AM"}`;
}

function nextOpenLabel(fromDate, now) {
  // fromDate is an ISO date; scan forward for the next scheduled day.
  const start = parseISODate(fromDate);
  for (let offset = 1; offset <= 7; offset++) {
    const date = addDays(start, offset);
    const schedule = scheduleForDate(date, offset);
    if (schedule.status === "SCHEDULED") {
      const easternToday = getEasternTime(now);
      const today = parseISODate(easternToday.date);
      const daysAhead = daysBetween(today, date);
      const dayLabel = daysAhead === 0 ? "today"
        : daysAhead === 1 ? "tomorrow" : schedule.day;
      return ` We open ${dayLabel} at ${formatHour(schedule.openingHour)}.`;
    }
  }
  return "";
}

/**
 * Short full-range answer for "what are your hours?" — open AND close,
 * never just the closing time. Named day gets that day's range; a
 * closed day says closed plus when we next open. Returns null when
 * the day cannot be understood.
 */
export function hoursRangeAnswer(requestedDay = "today", now = new Date()) {
  const data = getBusinessHours(requestedDay, now);
  if (!data) return null;

  if (data.status === "REGULAR_HOURS") {
    return "We're open 10 AM to 8 PM Monday through Saturday, and 12 PM to 6 PM on Sunday.";
  }
  if (data.status === "WEEKEND") {
    const [saturday, sunday] = data.days;
    const part = (day) => day.status === "SCHEDULED"
      ? `${day.day} ${formatHour(day.openingHour)} to ${formatHour(day.closingHour)}`
      : `${day.day} closed`;
    return `This weekend we're open ${part(saturday)}, and ${part(sunday)}.`;
  }
  if (data.status === "HOLIDAY_UNCONFIRMED") {
    return data.holiday
      ? `I don't have our ${data.holiday} hours confirmed yet.`
      : "I don't have our holiday hours confirmed yet.";
  }

  const dayLabel = data.isToday ? "today"
    : /^Tomorrow\b/.test(data.label ?? "") ? "tomorrow" : data.day;

  if (data.status === "CLOSED" && data.openingHour == null) {
    const closed = data.holiday
      ? `We're closed ${dayLabel} for ${data.holiday}.`
      : `We're closed ${dayLabel}.`;
    return closed + nextOpenLabel(data.date, now);
  }

  const range = `${formatHour(data.openingHour)} to ${formatHour(data.closingHour)}`;
  if (data.isToday && data.afterClosing) {
    return `We're closed for today — we were open ${range}.` +
      nextOpenLabel(data.date, now);
  }
  return `We're open ${range} ${dayLabel}.`;
}
