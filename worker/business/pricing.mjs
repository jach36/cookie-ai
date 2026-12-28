import { PRICING, SPECIALTY_FLAVORS } from "./menu.mjs";

import {
  validateFlavor,
  validateDollarAmount,
  validateQuantity,
} from "./validation.mjs";

export function getPricing({
  flavor = null,
  quantity = null,
  dollarAmount = null,
} = {}) {

  const normalizedFlavor = validateFlavor(flavor);

  if (flavor && !normalizedFlavor) {
    return {
      success: false,
      reason: "UNKNOWN_FLAVOR",
    };
  }

  if (SPECIALTY_FLAVORS.includes(normalizedFlavor)) {
    return {
      success: false,
      reason: "SPECIALTY_PRICING_UNCONFIRMED",
    };
  }

  if (quantity !== null && dollarAmount !== null) {
    return {
      success: false,
      reason: "CLARIFY_QUANTITY_OR_PRICE",
    };
  }

  if (dollarAmount !== null) {
    if (!validateDollarAmount(dollarAmount)) {
      return {
        success: false,
        reason: "INVALID_PACKAGE_PRICE",
      };
    }

    const cookies =
      (dollarAmount / PRICING.priceIncrement) *
      PRICING.cookiesPerIncrement;

    return {
      success: true,
      flavor: normalizedFlavor,
      price: dollarAmount,
      quantity: cookies,
    };
  }

  if (quantity !== null) {
    if (!validateQuantity(quantity)) {
      return {
        success: false,
        reason: "INVALID_QUANTITY",
      };
    }

    const increments = Math.ceil(
      quantity / PRICING.cookiesPerIncrement
    );

    const price = increments * PRICING.priceIncrement;

    if (price > PRICING.maximumPrice) {
      return {
        success: false,
        reason: "LARGE_ORDER",
      };
    }

    return {
      success: true,
      flavor: normalizedFlavor,
      requestedQuantity: quantity,
      quantity: increments * PRICING.cookiesPerIncrement,
      price,
    };
  }

  return {
    success: true,
    pricing: PRICING,
    specialtyPricesMayVary: true,
  };
}