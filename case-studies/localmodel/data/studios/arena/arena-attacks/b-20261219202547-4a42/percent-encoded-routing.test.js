import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "../../src/server.js";

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

// URL.pathname keeps percent-encoding; routing should decode it so that
// /%61pi/products (encoded "a") is the same route as /api/products.
test("percent-encoded pathnames route to the decoded path", async () => {
  const encoded = await fetch(base + "/%61pi/products");
  assert.equal(encoded.status, 200);
  assert.ok((await encoded.json()).some((p) => p.sku === "mug"));

  const encoded2 = await fetch(base + "/api/%70roducts");
  assert.equal(encoded2.status, 200);
});
