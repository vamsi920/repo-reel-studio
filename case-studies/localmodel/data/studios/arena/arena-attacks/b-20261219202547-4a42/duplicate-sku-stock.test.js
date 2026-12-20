import { test } from "node:test";
import assert from "node:assert/strict";
import { checkout } from "../../src/cart.js";

// Stock is per-sku, not per-line: 6 + 6 mugs is 12 > stock 10, 3 + 3 tees is 6 > stock 5.
test("checkout rejects duplicate lines whose combined qty exceeds stock", () => {
  assert.throws(() => checkout([{ sku: "mug", qty: 6 }, { sku: "mug", qty: 6 }]), /out of stock/);
  assert.throws(() => checkout([{ sku: "tee", qty: 3 }, { sku: "tee", qty: 3 }]), /out of stock/);
});
