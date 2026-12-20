import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "../src/server.js";

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const post = (path, body) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("GET / serves the storefront HTML", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(await res.text(), /Glimmer Shop/);
});

test("GET /api/products maps CATALOG with sku", async () => {
  const res = await fetch(base + "/api/products");
  assert.equal(res.status, 200);
  const products = await res.json();
  assert.deepEqual(products.find((p) => p.sku === "mug"), { sku: "mug", name: "Mug", price: 1250, stock: 10 });
  assert.equal(products.find((p) => p.sku === "cap").stock, 0);
});

test("POST /api/checkout delegates to checkout()", async () => {
  const res = await post("/api/checkout", { items: [{ sku: "mug", qty: 2 }], coupon: "SAVE10" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { subtotal: 2500, discounted: 2250, shipping: 499, total: 2749 });
});

test("POST /api/checkout rejects missing or empty items with 400", async () => {
  assert.equal((await post("/api/checkout", {})).status, 400);
  assert.equal((await post("/api/checkout", { items: [] })).status, 400);
  assert.equal((await post("/api/checkout", { items: "mug" })).status, 400);
});

test("unknown routes 404; handler errors surface as JSON errors", async () => {
  assert.equal((await fetch(base + "/nope")).status, 404);
  const res = await post("/api/checkout", { items: [{ sku: "nope", qty: 1 }] });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /unknown sku/);
});
