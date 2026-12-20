import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { server } from "../../src/server.js";

// A request target that fails URL parsing is a client error, like malformed
// JSON (400), not a server fault (500).
test("malformed request target returns 400, not 500", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;
    const response = await new Promise((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.end("GET http://[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
      });
      let data = "";
      socket.on("data", (chunk) => { data += chunk; });
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
      setTimeout(() => { socket.destroy(); resolve(data); }, 3000);
    });
    assert.match(response, /^HTTP\/1\.1 400 /);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
