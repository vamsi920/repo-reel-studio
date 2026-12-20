import { test } from "node:test";
import assert from "node:assert/strict";
import { checkout } from "../../src/cart.js";

// An empty cart is not a purchasable order: the server rejects empty items
// with 400, so checkout() itself must reject [] instead of returning a
// $4.99 shipping-only order.
test("checkout rejects an empty items array", () => {
  assert.throws(() => checkout([]), /items|empty/i);
});
