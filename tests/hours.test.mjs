import test from "node:test";
import assert from "node:assert/strict";
import {
  getBusinessHours,
  getBusinessStatus,
} from "../worker/business/hours.mjs";
import { executeAction } from "../worker/ai/actions/executor.mjs";
import { generateConversationResponse } from "../worker/ai/conversation/response.mjs";

const scenarios = [
  ["2026-12-22T01:00:00-05:00", "CLOSED"],
  ["2026-12-22T09:29:00-05:00", "CLOSED"],
  ["2026-12-22T09:30:00-05:00", "OPENING_SOON"],
  ["2026-12-22T09:59:00-05:00", "OPENING_SOON"],
  ["2026-12-22T10:00:00-05:00", "OPEN"],
  ["2026-12-22T19:29:00-05:00", "OPEN"],
  ["2026-12-22T19:30:00-05:00", "CLOSING_SOON"],
  ["2026-12-22T20:00:00-05:00", "CLOSED"],
  ["2026-12-27T11:29:00-05:00", "CLOSED"],
  ["2026-12-27T11:30:00-05:00", "OPENING_SOON"],
  ["2026-12-27T12:00:00-05:00", "OPEN"],
  ["2026-12-25T09:45:00-05:00", "HOLIDAY_UNCONFIRMED"],
];

for (const [date, expectedStatus] of scenarios) {
  test(`${date} should return ${expectedStatus}`, () => {
    const result = getBusinessStatus(new Date(date));

    assert.equal(result.status, expectedStatus);

    assert.equal(
      result.openingSoon,
      expectedStatus === "OPENING_SOON"
    );

    assert.equal(
      result.closingSoon,
      expectedStatus === "CLOSING_SOON"
    );
  });
}

test("Correctly calculates minutes until opening", () => {
  const result = getBusinessStatus(
    new Date("2026-12-22T09:45:00-05:00")
  );

  assert.equal(result.minutesUntilOpening, 15);
});

test("Correctly calculates minutes until closing", () => {
  const result = getBusinessStatus(
    new Date("2026-12-22T19:45:00-05:00")
  );

  assert.equal(result.minutesUntilClosing, 15);
});

test("Correctly handles Eastern daylight saving time", () => {
  const result = getBusinessStatus(
    new Date("2026-07-07T14:00:00Z")
  );

  assert.equal(result.status, "OPEN");
  assert.equal(result.minutesUntilClosing, 600);
});
// Regression coverage for future-hours questions. The executor used to
// reject every day except the literal string "today" with
// FUTURE_SCHEDULE_NOT_IMPLEMENTED, so "tomorrow", a weekday name, or
// even today's weekday name all produced
// "I couldn't confirm the hours for that day."
const sundayEvening = new Date("2026-12-27T18:53:00-05:00");

async function spokenHours(day, now = sundayEvening) {
  const result = await executeAction({ type: "GET_HOURS", day }, now);
  return generateConversationResponse({
    results: [result],
    clarifications: [],
  });
}

test("Today's weekday name resolves to today, not an error", async () => {
  assert.equal(
    await spokenHours("Sunday"),
    "We're closed for today — we were open noon to six. " +
      "We open again tomorrow at ten."
  );
});

test("Tomorrow and its weekday name give tomorrow's hours", async () => {
  const expected =
    "Tomorrow we're open ten to eight.";

  assert.equal(await spokenHours("tomorrow"), expected);
  assert.equal(await spokenHours("Monday"), expected);
  assert.equal(await spokenHours("December 28"), expected);
  assert.equal(await spokenHours("12/28"), expected);
});

test("Future weekdays resolve to their next occurrence", async () => {
  assert.equal(
    await spokenHours("Saturday"),
    "Saturday we're open ten to eight."
  );
  assert.equal(
    await spokenHours("next Saturday"),
    "Saturday we're open ten to eight."
  );

  const saturday = getBusinessHours("Saturday", sundayEvening);
  assert.equal(saturday.date, "2027-01-02");
  assert.equal(saturday.openingHour, 10);
  assert.equal(saturday.closingHour, 20);
});

test("Weekend and regular-hours questions are answered", async () => {
  assert.equal(
    await spokenHours("this weekend"),
    "This weekend: Saturday we're open ten to eight. " +
      "Sunday we're open noon to six."
  );
  assert.match(await spokenHours("next week"), /open ten to eight Monday through Saturday, and noon to six on Sunday/);
});

test("Unconfirmed holiday hours are named, not guessed", async () => {
  assert.equal(
    await spokenHours("Christmas Day", new Date("2026-12-22T12:00:00-05:00")),
    "I don't have our Christmas Day hours confirmed yet."
  );
});

test("New Year hours apply only to the confirmed dates in Eastern time", async () => {
  for (const [name, date] of [["New Year's Eve", "2026-12-31"], ["New Year's Day", "2027-01-01"]]) {
    assert.match(await spokenHours(name), /ten to six/);
    assert.equal(getBusinessHours(name, sundayEvening).date, date);
    const at = time => getBusinessHours("today", new Date(date + "T" + time + ":00-05:00"));
    assert.equal(at("09:59").isOpen, false);
    assert.equal(at("10:00").isOpen, true);
    assert.equal(at("17:59").minutesUntilClosing, 1);
    assert.equal(at("18:00").afterClosing, true);
    assert.equal(getBusinessHours(name, new Date("2027-01-02T12:00:00-05:00")).status, "HOLIDAY_UNCONFIRMED");
  }
});

test("An unrecognized day asks which day was meant", async () => {
  assert.equal(getBusinessHours("someday", sundayEvening), null);
  assert.match(await spokenHours("someday"), /Which day did you mean/);
});

test("Opening time is answered before opening", async () => {
  assert.equal(
    await spokenHours("today", new Date("2026-12-28T08:00:00-05:00")),
    "We're not open yet — we open at ten today and close at eight."
  );
});
