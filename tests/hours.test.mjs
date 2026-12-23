import test from "node:test";
import assert from "node:assert/strict";
import { getBusinessStatus } from "../worker/business/hours.mjs";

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