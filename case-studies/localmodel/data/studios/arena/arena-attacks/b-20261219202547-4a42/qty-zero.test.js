import { test } from "node:test";
import assert from "node:assert/strict";
import { subtotal, checkout } from "../../src/cart.js";

// qty must be a positive integer (the error message / existing tests reject
// 1.5 and -1); 0 is not positive and must be rejected too.
test("qty 0 is rejected as not a positive integer", () => {
  assert.throws(() => subtotal([{ sku: "mug", qty: 0 }]), /positive integer/);
  assert.throws(() => checkout([{ sku: "mug", qty: 0 }]), /positive integer/);
});
