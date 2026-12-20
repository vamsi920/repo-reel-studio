import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCoupon } from "../../src/cart.js";

// Amounts are integer cents (cart.js header). applyCoupon must reject
// non-number, non-finite, negative, and fractional-cent amounts instead of
// returning NaN, negative, or fractional "discounted" totals.
test("applyCoupon rejects non-integer-cent amounts", () => {
  for (const amount of [NaN, Infinity, -100, "1000", 1000.5]) {
    assert.throws(() => applyCoupon(amount, "SAVE10"), /amount|integer|cents/i, String(amount));
  }
});
