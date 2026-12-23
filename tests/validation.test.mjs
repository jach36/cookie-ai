import test from "node:test";
import assert from "node:assert/strict";

import {
  validateFlavor,
  validateQuantity,
  validateDollarAmount,
  validateInventoryRequest,
} from "../worker/business/validation.mjs";

test("Recognizes valid flavors", () => {
  assert.equal(
    validateFlavor("Chocolate Chip"),
    "Chocolate Chip"
  );
});

test("Normalizes sugar cookies", () => {
  assert.equal(
    validateFlavor("sugar cookies"),
    "Snickerdoodles"
  );
});

test("Rejects nonexistent flavors", () => {
  assert.equal(
    validateFlavor("Strawberry Cheesecake"),
    null
  );
});

test("Allows two-cookie inventory inquiries", () => {
  assert.equal(validateQuantity(2), true);
});

test("Rejects negative quantities", () => {
  assert.equal(validateQuantity(-5), false);
});

test("Accepts valid package prices", () => {
  assert.equal(validateDollarAmount(15), true);
});

test("Rejects invalid package prices", () => {
  assert.equal(validateDollarAmount(13), false);
});

test("Requires quantity clarification", () => {
  const result = validateInventoryRequest({
    flavor: "Snickerdoodles",
    quantity: null,
    dollarAmount: null,
  });

  assert.equal(result.valid, false);
  assert.equal(result.reason, "MISSING_QUANTITY");
});

test("Accepts valid inventory requests", () => {
  const result = validateInventoryRequest({
    flavor: "Peanut Butter",
    quantity: 14,
    dollarAmount: null,
  });

  assert.equal(result.valid, true);
});