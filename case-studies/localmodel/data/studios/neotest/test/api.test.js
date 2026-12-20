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

test("GET /api/products: JSON array, unique skus, integer cents", async () => {
  const res = await fetch(base + "/api/products");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/json/);
  const products = await res.json();
  assert.ok(Array.isArray(products) && products.length > 0);
  assert.equal(new Set(products.map((p) => p.sku)).size, products.length);
  for (const p of products) {
    assert.equal(typeof p.sku, "string");
    assert.equal(typeof p.name, "string");
    assert.ok(Number.isInteger(p.price) && p.price > 0);
    assert.ok(Number.isInteger(p.stock) && p.stock >= 0);
  }
});

test("POST /api/checkout: schema and total invariants", async () => {
  const res = await post({ items: [{ sku: "tee", qty: 2 }], coupon: "SAVE10" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ["discounted", "shipping", "subtotal", "total"]);
  for (const v of Object.values(body)) assert.ok(Number.isInteger(v));
  assert.equal(body.total, body.discounted + body.shipping);
  assert.ok(body.discounted <= body.subtotal);
  assert.ok([0, 499].includes(body.shipping));
  assert.deepEqual(body, { subtotal: 4000, discounted: 3600, shipping: 499, total: 4099 });
});

test("POST /api/checkout: 400 for missing/empty items, 404 for unknown route", async () => {
  assert.equal((await post({})).status, 400);
  assert.deepEqual(await (await post({ items: [] })).json(), { error: "items required" });
  const res = await fetch(base + "/api/unknown");
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "not found" });
});
