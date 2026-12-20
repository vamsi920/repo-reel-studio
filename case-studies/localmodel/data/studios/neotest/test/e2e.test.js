import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "../src/server.js";

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const post = (body) =>
  fetch(base + "/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("flow: land, browse, check out in stock", async () => {
  assert.equal((await fetch(base + "/")).status, 200);
  const products = await (await fetch(base + "/api/products")).json();
  const mug = products.find((p) => p.sku === "mug");
  assert.equal(mug.price, 1250);
  const expected = { subtotal: 2500, discounted: 2500, shipping: 499, total: 2999 };
  assert.deepEqual(await (await post({ items: [{ sku: "mug", qty: 2 }] })).json(), expected);
});

test("flow: coupon checkout crosses the free-shipping threshold", async () => {
  const res = await post({ items: [{ sku: "tee", qty: 3 }], coupon: "SAVE10" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { subtotal: 6000, discounted: 5400, shipping: 0, total: 5400 });
});

test("flow: out-of-stock and invalid-coupon checkouts are rejected", async () => {
  assert.notEqual((await post({ items: [{ sku: "cap", qty: 1 }] })).status, 200);
  assert.notEqual((await post({ items: [{ sku: "mug", qty: 11 }] })).status, 200);
  assert.notEqual((await post({ items: [{ sku: "mug", qty: 1 }], coupon: "BOGUS" })).status, 200);
});
