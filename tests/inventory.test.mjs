import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  updateInventory,
  getInventory,
  getConfirmation,
  cacheConfirmation,
  clearInventory,
} from "../worker/inventory/cache.mjs";

import {
  createConfirmation,
  CONFIRMATION_TYPES,
} from "../worker/inventory/confirmation.mjs";

import {
  checkAvailability,
  checkMultipleAvailability,
} from "../worker/inventory/availability.mjs";

const NOW = Date.parse("2026-12-22T14:00:00-05:00");
const MINUTE = 60 * 1000;

beforeEach(() => {
  clearInventory();
});

test("Stores exact inventory quantities", () => {
  updateInventory("Snickerdoodles", 30, NOW);

  const result = getInventory("Snickerdoodles", NOW);

  assert.equal(result.quantity, 30);
});

test("Returns null for unknown inventory", () => {
  const result = getInventory("Chocolate Chip", NOW);

  assert.equal(result, null);
});

test("Inventory remains available after 14 minutes", () => {
  updateInventory("Snickerdoodles", 30, NOW);

  const result = getInventory(
    "Snickerdoodles",
    NOW + 14 * MINUTE
  );

  assert.equal(result.quantity, 30);
});

test("Inventory expires after 15 minutes", () => {
  updateInventory("Snickerdoodles", 30, NOW);

  const result = getInventory(
    "Snickerdoodles",
    NOW + 15 * MINUTE
  );

  assert.equal(result, null);
});

test("Sold-out inventory expires after 5 minutes", () => {
  updateInventory("Peanut Butter", 0, NOW);

  const result = getInventory(
    "Peanut Butter",
    NOW + 5 * MINUTE
  );

  assert.equal(result, null);
});

test("Employee confirmation resets expiration", () => {
  updateInventory("Snickerdoodles", 20, NOW);

  updateInventory(
    "Snickerdoodles",
    16,
    NOW + 8 * MINUTE
  );

  const result = getInventory(
    "Snickerdoodles",
    NOW + 16 * MINUTE
  );

  assert.equal(result.quantity, 16);
});

test("Customer inquiries do not reset expiration", () => {
  updateInventory("Snickerdoodles", 20, NOW);

  getInventory(
    "Snickerdoodles",
    NOW + 10 * MINUTE
  );

  const result = getInventory(
    "Snickerdoodles",
    NOW + 16 * MINUTE
  );

  assert.equal(result, null);
});

test("Older confirmations cannot overwrite newer inventory", () => {
  updateInventory(
    "Chocolate Chip",
    20,
    NOW + 5 * MINUTE
  );

  updateInventory("Chocolate Chip", 40, NOW);

  const result = getInventory(
    "Chocolate Chip",
    NOW + 6 * MINUTE
  );

  assert.equal(result.quantity, 20);
});

test("Each flavor expires independently", () => {
  updateInventory("Snickerdoodles", 30, NOW);

  updateInventory(
    "Chocolate Chip",
    20,
    NOW + 5 * MINUTE
  );

  const time = NOW + 16 * MINUTE;

  assert.equal(getInventory("Snickerdoodles", time), null);
  assert.equal(getInventory("Chocolate Chip", time).quantity, 20);
});

test("Requires confirmation when inventory is unknown", () => {
  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 7,
  }, NOW);

  assert.equal(result.status, "NEEDS_CONFIRMATION");
});

test("Uses cached inventory when sufficient", () => {
  updateInventory("Snickerdoodles", 30, NOW);

  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 7,
  }, NOW);

  assert.equal(result.status, "RECENTLY_AVAILABLE");
});

test("Accepts requests exactly at the safety threshold", () => {
  updateInventory("Snickerdoodles", 20, NOW);

  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 15,
  }, NOW);

  assert.equal(result.status, "RECENTLY_AVAILABLE");
});

test("Requires confirmation above the safety threshold", () => {
  updateInventory("Snickerdoodles", 20, NOW);

  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 16,
  }, NOW);

  assert.equal(result.status, "NEEDS_CONFIRMATION");
  assert.equal(result.reason, "LOW_INVENTORY_MARGIN");
});

test("Recognizes recently sold-out inventory", () => {
  updateInventory("Peanut Butter", 0, NOW);

  const result = checkAvailability({
    flavor: "Peanut Butter",
    quantity: 7,
  }, NOW);

  assert.equal(result.status, "RECENTLY_SOLD_OUT");
});

test("Greater-than confirmation stores a minimum quantity", () => {
  cacheConfirmation(createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 28,
    type: CONFIRMATION_TYPES.GREATER_THAN,
    now: NOW,
  }));

  const result = getConfirmation("Snickerdoodles", NOW);

  assert.equal(result.minimumQuantity, 29);
  assert.equal(result.exactQuantity, null);
});

test("Approximate inventory supports smaller requests", () => {
  cacheConfirmation(createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 28,
    type: CONFIRMATION_TYPES.GREATER_THAN,
    now: NOW,
  }));

  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 7,
  }, NOW);

  assert.equal(result.status, "RECENTLY_AVAILABLE");
});

test("Approximate inventory respects safety margins", () => {
  cacheConfirmation(createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 28,
    type: CONFIRMATION_TYPES.GREATER_THAN,
    now: NOW,
  }));

  const result = checkAvailability({
    flavor: "Snickerdoodles",
    quantity: 28,
  }, NOW);

  assert.equal(result.status, "NEEDS_CONFIRMATION");
});

test("Reject does not automatically mean sold out", () => {
  cacheConfirmation(createConfirmation({
    flavor: "Peanut Butter",
    requestedQuantity: 14,
    type: CONFIRMATION_TYPES.REJECTED,
    now: NOW,
  }));

  const result = checkAvailability({
    flavor: "Peanut Butter",
    quantity: 7,
  }, NOW);

  assert.equal(result.status, "NEEDS_CONFIRMATION");
});

test("Only requests employee confirmation for necessary flavors", () => {
  updateInventory("Snickerdoodles", 30, NOW);
  updateInventory("Chocolate Chip", 20, NOW);
  updateInventory("Peanut Butter", 8, NOW);

  const result = checkMultipleAvailability([
    { flavor: "Snickerdoodles", quantity: 7 },
    { flavor: "Chocolate Chip", quantity: 7 },
    { flavor: "Peanut Butter", quantity: 7 },
    { flavor: "Butter Crunch", quantity: 7 },
  ], NOW);

  assert.equal(result.requiresEmployee, true);
  assert.equal(result.confirmationRequired.length, 2);

  assert.deepEqual(
    result.confirmationRequired.map(item => item.flavor),
    ["Peanut Butter", "Butter Crunch"]
  );
});