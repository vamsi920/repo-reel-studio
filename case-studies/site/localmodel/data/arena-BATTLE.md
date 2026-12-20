# Red vs Blue: glimmer-shop

**Result:** Blue survived: 10 attack(s), 0 blocked, 10 landed and fixed, 0 standing
**Ship:** yes, nothing Red threw is still landing
**Rounds:** 2 of 2 · **Started:** 2026-12-19T20:25:47.369Z · **Finished:** 2026-12-19T20:51:58.212Z
**Tamper guard:** on (tree fingerprinted around every Red turn)

Every result below was measured by the studio: it ran each attack command and read the exit code.

| Attack | Round | Category | Target | First run | Now |
| --- | --- | --- | --- | --- | --- |
| Duplicate lines bypass per-sku stock limit | 1 | logic | src/cart.js | landed | blocked |
| Inherited prototype keys as sku produce null/NaN totals | 1 | injection | src/cart.js | landed | blocked |
| qty 0 accepted despite 'positive integer' rule | 1 | boundary | src/cart.js | landed | blocked |
| Malformed / wrong-typed checkout bodies return 500 instead of 400 | 1 | type | src/server.js | landed | blocked |
| Query string makes valid routes 404 | 1 | encoding | src/server.js | landed | blocked |
| checkout([]) returns a shipping-only order instead of rejecting empty cart | 2 | boundary | src/cart.js | landed | blocked |
| Symbol sku crashes with TypeError instead of 'unknown sku' | 2 | type | src/cart.js | landed | blocked |
| applyCoupon accepts non-integer-cent / negative / string amounts | 2 | boundary | src/cart.js | landed | blocked |
| Malformed request target returns 500 instead of 400 | 2 | type | src/server.js | landed | blocked |
| Percent-encoded pathnames 404 instead of routing decoded | 2 | encoding | src/server.js | landed | blocked |

Score: Red 10 hit(s), Blue 10 block(s).

## Hits

### Duplicate lines bypass per-sku stock limit
- Expectation: checkout([{mug,6},{mug,6}]) and [{tee,3},{tee,3}] throw 'out of stock' since combined qty exceeds stock 10 / 5
- Basis: README: 'you cannot buy more than the stock'; cart.test.js 'allows exactly the stock, rejects one more'
- Command: `node --test arena-attacks/b-20261219202547-4a42/duplicate-sku-stock.test.js`
- Files: arena-attacks/b-20261219202547-4a42/duplicate-sku-stock.test.js
- Status: blocked — checkout() now aggregates qty per SKU into a Map and checks combined qty against stock.

### Inherited prototype keys as sku produce null/NaN totals
- Expectation: checkout/subtotal with sku __proto__, constructor or toString throws 'unknown sku' and never returns null/NaN totals
- Basis: cart.js throws 'unknown sku' for unknown skus; README: totals are integer cents
- Command: `node --test arena-attacks/b-20261219202547-4a42/prototype-sku-nan.test.js`
- Files: arena-attacks/b-20261219202547-4a42/prototype-sku-nan.test.js
- Status: blocked — subtotal(), checkout() and applyCoupon() use Object.hasOwn, so __proto__/constructor/toString are unknown sku / invalid coupon.

### qty 0 accepted despite 'positive integer' rule
- Expectation: subtotal/checkout with qty 0 throws /positive integer/ (0 is not positive)
- Basis: cart.js error message 'qty must be a positive integer'; cart.test.js rejects 1.5 and -1 with that message
- Command: `node --test arena-attacks/b-20261219202547-4a42/qty-zero.test.js`
- Files: arena-attacks/b-20261219202547-4a42/qty-zero.test.js
- Status: blocked — qty check is now qty < 1 instead of qty < 0 in subtotal() and checkout().

### Malformed / wrong-typed checkout bodies return 500 instead of 400
- Expectation: POST /api/checkout with malformed JSON, numeric coupon, or [null] items returns 400, not 500
- Basis: server.js returns 400 {error:'items required'} for missing/empty items; bad client payloads are 400-class, not server faults
- Command: `node --test arena-attacks/b-20261219202547-4a42/server-client-errors-400.test.js`
- Files: arena-attacks/b-20261219202547-4a42/server-client-errors-400.test.js
- Status: blocked — server.js parses JSON in its own try/catch (400 invalid JSON), validates body/items shape, and maps cart validation errors to 400.

### Query string makes valid routes 404
- Expectation: GET /?x=1, GET /api/products?x=1 and POST /api/checkout?x=1 behave as the bare paths (200)
- Basis: README documents GET /api/products and POST /api/checkout; a query string is not part of the path
- Command: `node --test arena-attacks/b-20261219202547-4a42/query-string-routing.test.js`
- Files: arena-attacks/b-20261219202547-4a42/query-string-routing.test.js
- Status: blocked — server.js routes on new URL(req.url).pathname instead of raw req.url.

### checkout([]) returns a shipping-only order instead of rejecting empty cart
- Expectation: checkout([]) throws (empty/items error) instead of returning {subtotal:0, discounted:0, shipping:499, total:499}
- Basis: server.js rejects empty items with 400 'items required'; checkout() should enforce the same invariant, not charge shipping on an empty cart
- Command: `node --test arena-attacks/b-20261219202547-4a42/empty-checkout.test.js`
- Files: arena-attacks/b-20261219202547-4a42/empty-checkout.test.js
- Status: blocked — checkout() throws 'items must be a non-empty array' for [] / non-arrays, matching the server's 400.

### Symbol sku crashes with TypeError instead of 'unknown sku'
- Expectation: subtotal/checkout with sku Symbol('mug') throws /unknown sku/, not 'Cannot convert a Symbol value to a string'
- Basis: cart.js throws 'unknown sku' for any sku not in CATALOG; a Symbol is not in the catalog
- Command: `node --test arena-attacks/b-20261219202547-4a42/symbol-sku.test.js`
- Files: arena-attacks/b-20261219202547-4a42/symbol-sku.test.js
- Status: blocked — subtotal() and checkout() require typeof sku === 'string' and use a symbol-safe describe() in the unknown sku error.

### applyCoupon accepts non-integer-cent / negative / string amounts
- Expectation: applyCoupon(NaN|Infinity|-100|'1000'|1000.5, 'SAVE10') throws instead of returning NaN, negative, or fractional discounted totals
- Basis: cart.js header 'Prices are integer cents'; README: checkout returns totals in integer cents
- Command: `node --test arena-attacks/b-20261219202547-4a42/apply-coupon-noninteger-amount.test.js`
- Files: arena-attacks/b-20261219202547-4a42/apply-coupon-noninteger-amount.test.js
- Status: blocked — applyCoupon() now rejects non-integer or negative amounts with 'amount must be a non-negative integer number of cents'.

### Malformed request target returns 500 instead of 400
- Expectation: GET http://[ returns HTTP 400 (client error, like malformed JSON), not HTTP 500 {error:'Invalid URL'}
- Basis: server.js returns 400 for malformed JSON and client validation errors; a bad request target is a client fault
- Command: `node --test arena-attacks/b-20261219202547-4a42/malformed-url-500.test.js`
- Files: arena-attacks/b-20261219202547-4a42/malformed-url-500.test.js
- Status: blocked — server.js parses the request target in its own try/catch before routing and returns 400 'invalid request target'.

### Percent-encoded pathnames 404 instead of routing decoded
- Expectation: GET /%61pi/products and /api/%70roducts return 200 with the catalog, same as /api/products
- Basis: README documents GET /api/products; pathname percent-encoding is an encoding of the same path, not a different route
- Command: `node --test arena-attacks/b-20261219202547-4a42/percent-encoded-routing.test.js`
- Files: arena-attacks/b-20261219202547-4a42/percent-encoded-routing.test.js
- Status: blocked — server.js decodes the pathname with decodeURIComponent before route matching.

Attack tests live in `arena-attacks/b-20261219202547-4a42/`. Commit them to keep them as regression tests.
