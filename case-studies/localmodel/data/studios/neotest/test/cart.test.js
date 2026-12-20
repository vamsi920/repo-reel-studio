import { test } from "node:test";
import assert from "node:assert/strict";
import { subtotal, applyCoupon, shipping, checkout } from "../src/cart.js";

test("subtotal sums integer-cent prices", () => {
  assert.equal(subtotal([{ sku: "mug", qty: 2 }, { sku: "tee", qty: 1 }]), 4500);
  assert.equal(subtotal([]), 0);
});

test("subtotal rejects unknown sku and bad qty", () => {
  assert.throws(() => subtotal([{ sku: "nope", qty: 1 }]), /unknown sku/);
  assert.throws(() => subtotal([{ sku: "mug", qty: 1.5 }]), /positive integer/);
  assert.throws(() => subtotal([{ sku: "mug", qty: -1 }]), /positive integer/);
});

test("applyCoupon: no code is a no-op, SAVE10 is 10% off and case-insensitive", () => {
  assert.equal(applyCoupon(1250), 1250);
  assert.equal(applyCoupon(1250, ""), 1250);
  assert.equal(applyCoupon(1250, "SAVE10"), 1125);
  assert.equal(applyCoupon(1599, "save10"), 1439);
  assert.throws(() => applyCoupon(1000, "BOGUS"), /invalid coupon/);
});

test("FIVEOFF takes $5.00 only at a subtotal of at least $25.00", () => {
  assert.equal(applyCoupon(2499, "FIVEOFF"), 2499);
  assert.equal(applyCoupon(2500, "FIVEOFF"), 2000);
  assert.equal(applyCoupon(3000, "FIVEOFF"), 2500);
});

test("shipping is free on $50.00 or more, $4.99 below", () => {
  assert.equal(shipping(0), 499);
  assert.equal(shipping(4999), 499);
  assert.equal(shipping(5000), 0);
  assert.equal(shipping(5001), 0);
});

test("checkout totals in integer cents", () => {
  assert.deepEqual(checkout([{ sku: "mug", qty: 2 }]),
    { subtotal: 2500, discounted: 2500, shipping: 499, total: 2999 });
  assert.deepEqual(checkout([{ sku: "mug", qty: 2 }], "SAVE10"),
    { subtotal: 2500, discounted: 2250, shipping: 499, total: 2749 });
  assert.deepEqual(checkout([{ sku: "tee", qty: 3 }], "SAVE10"),
    { subtotal: 6000, discounted: 5400, shipping: 0, total: 5400 });
  assert.deepEqual(checkout([{ sku: "mug", qty: 4 }]),
    { subtotal: 5000, discounted: 5000, shipping: 0, total: 5000 });
});

test("checkout allows exactly the stock, rejects one more", () => {
  assert.doesNotThrow(() => checkout([{ sku: "mug", qty: 10 }]));
  assert.doesNotThrow(() => checkout([{ sku: "tee", qty: 5 }]));
  assert.throws(() => checkout([{ sku: "mug", qty: 11 }]), /out of stock/);
  assert.throws(() => checkout([{ sku: "cap", qty: 1 }]), /out of stock/);
  assert.throws(() => checkout([{ sku: "nope", qty: 1 }]), /unknown sku/);
  assert.throws(() => checkout([{ sku: "mug", qty: 1 }], "BOGUS"), /invalid coupon/);
});
