import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "../../src/server.js";

let base;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const postRaw = (raw) =>
  fetch(base + "/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: raw });

// Malformed JSON and wrong-typed payload fields are client errors (400,
// as for missing/empty items), not server faults (500).
test("POST /api/checkout returns 400, not 500, for malformed / wrong-typed bodies", async () => {
  assert.equal((await postRaw("{not json")).status, 400);
  assert.equal((await postRaw(JSON.stringify({ items: [{ sku: "mug", qty: 2 }], coupon: 123 }))).status, 400);
  assert.equal((await postRaw(JSON.stringify({ items: [null] }))).status, 400);
});
