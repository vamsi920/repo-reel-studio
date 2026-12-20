import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "../../src/server.js";

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

// A query string must not change which route a request hits.
test("routes match on pathname, ignoring query string", async () => {
  const products = await fetch(base + "/api/products?x=1");
  assert.equal(products.status, 200);
  assert.ok((await products.json()).some((p) => p.sku === "mug"));

  const home = await fetch(base + "/?x=1");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Glimmer Shop/);

  const checkoutRes = await fetch(base + "/api/checkout?x=1", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ sku: "mug", qty: 2 }] }),
  });
  assert.equal(checkoutRes.status, 200);
  assert.deepEqual(await checkoutRes.json(), { subtotal: 2500, discounted: 2500, shipping: 499, total: 2999 });
});
