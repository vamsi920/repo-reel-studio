#!/usr/bin/env node
// Tiny stdio MCP server for the mock-LLM E2E suite. Behaviour is read from
// the file named by env BF_MCP_MODE_FILE at every start: "ok" (default), "exit" (dies at once),
// "hang" (never answers), "slowtool" (tool call never returns).
import { readFileSync, appendFileSync } from "node:fs";

const modeFile = process.env.BF_MCP_MODE_FILE;
let mode = "ok";
try {
  mode = readFileSync(modeFile, "utf8").trim() || "ok";
} catch {}
const log = (m) => {
  try {
    appendFileSync(
      `${modeFile}.log`,
      `${new Date().toISOString()} ${process.pid} ${m}\n`,
    );
  } catch {}
};
log(`start mode=${mode}`);
if (mode === "exit") process.exit(3);

let buf = "";
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    log(`recv ${msg.method ?? "response"}`);
    if (mode === "hang") continue;
    if (msg.id === undefined) continue;
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: msg.params?.protocolVersion ?? "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "bf-echo", version: "1.0.0" },
        },
      });
    } else if (msg.method === "tools/list") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "bf_echo",
              description: "Echo text back with a marker",
              inputSchema: {
                type: "object",
                properties: { text: { type: "string" } },
                required: ["text"],
              },
            },
          ],
        },
      });
    } else if (msg.method === "tools/call") {
      if (mode === "slowtool") continue;
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [
            { type: "text", text: `BF_ECHO_OK:${msg.params?.arguments?.text}` },
          ],
        },
      });
    } else if (msg.method === "ping") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: "no" },
      });
    }
  }
});
