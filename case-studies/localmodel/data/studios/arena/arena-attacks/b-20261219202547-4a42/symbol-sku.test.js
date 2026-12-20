import { test } from "node:test";
import assert from "node:assert/strict";
import { subtotal, checkout } from "../../src/cart.js";

// A non-string sku is simply not in the catalog; it must be reported as an
// unknown sku, not crash with a TypeError from stringifying a Symbol.
test("Symbol sku is rejected as unknown sku, not a TypeError", () => {
  assert.throws(() => subtotal([{ sku: Symbol("mug"), qty: 1 }]), /unknown sku/);
  assert.throws(() => checkout([{ sku: Symbol("mug"), qty: 1 }]), /unknown sku/);
});
