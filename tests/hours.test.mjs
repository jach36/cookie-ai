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
  ["2026-12-22T18:29:00-05:00", "OPEN"],
  ["2026-12-22T18:30:00-05:00", "CLOSING_SOON"],
  ["2026-12-22T19:00:00-05:00", "CLOSED"],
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
    new Date("2026-12-22T18:45:00-05:00")
  );

  assert.equal(result.minutesUntilClosing, 15);
});

test("Correctly handles Eastern daylight saving time", () => {
  const result = getBusinessStatus(
    new Date("2026-07-07T14:00:00Z")
  );

  assert.equal(result.status, "OPEN");
  assert.equal(result.minutesUntilClosing, 540);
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
    "We're closed for today. Today's hours were noon to 5 PM. " +
      "We open again tomorrow at 10 AM."
  );
});

test("Tomorrow and its weekday name give tomorrow's hours", async () => {
  const expected =
    "Tomorrow, Monday, December 28, our hours are 10 AM to 7 PM Eastern.";

  assert.equal(await spokenHours("tomorrow"), expected);
  assert.equal(await spokenHours("Monday"), expected);
  assert.equal(await spokenHours("December 28"), expected);
  assert.equal(await spokenHours("12/28"), expected);
});

test("Future weekdays resolve to their next occurrence", async () => {
  assert.equal(
    await spokenHours("Saturday"),
    "Saturday, January 2, our hours are 10 AM to 7 PM Eastern."
  );
  assert.equal(
    await spokenHours("next Saturday"),
    "Saturday, January 2, our hours are 10 AM to 7 PM Eastern."
  );

  const saturday = getBusinessHours("Saturday", sundayEvening);
  assert.equal(saturday.date, "2027-01-02");
  assert.equal(saturday.openingHour, 10);
  assert.equal(saturday.closingHour, 19);
});

test("Weekend and regular-hours questions are answered", async () => {
  assert.equal(
    await spokenHours("this weekend"),
    "This weekend: Saturday, January 2, our hours are 10 AM to 7 PM Eastern. " +
      "Sunday, January 3, our hours are noon to 5 PM Eastern."
  );
  assert.match(await spokenHours("next week"), /Regular hours are 10 AM/);
});

test("Unconfirmed holiday hours are named, not guessed", async () => {
  assert.equal(
    await spokenHours("Christmas Day", new Date("2026-12-22T12:00:00-05:00")),
    "Our Christmas Day hours haven't been confirmed yet."
  );
  assert.equal(
    await spokenHours("New Year's Day"),
    "Our New Year's Day hours haven't been confirmed yet."
  );
});

test("An unrecognized day asks which day was meant", async () => {
  assert.equal(getBusinessHours("someday", sundayEvening), null);
  assert.match(await spokenHours("someday"), /Which day did you mean/);
});

test("Opening time is answered before opening", async () => {
  assert.equal(
    await spokenHours("today", new Date("2026-12-28T08:00:00-05:00")),
    "We're not open yet. We open at 10 AM today and close at 7 PM."
  );
});
