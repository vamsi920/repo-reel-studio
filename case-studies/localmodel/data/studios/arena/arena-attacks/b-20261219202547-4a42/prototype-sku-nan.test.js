import { test } from "node:test";
import assert from "node:assert/strict";
import { subtotal, checkout } from "../../src/cart.js";

// Inherited Object.prototype keys are not catalog entries; they must be
// rejected as unknown skus instead of producing NaN / null totals.
test("inherited prototype keys are unknown skus, not products", () => {
  for (const sku of ["__proto__", "constructor", "toString"]) {
    assert.throws(() => checkout([{ sku, qty: 1 }]), /unknown sku/, sku);
  }
  assert.throws(() => subtotal([{ sku: "__proto__", qty: 1 }]), /unknown sku/);
});
