#!/usr/bin/env node
/**
 * Checks a running agent-access gateway from the outside, with real sockets
 * and a real agent-server behind it.
 *
 *   node tests/e2e/agent-access/smoke.mjs http://127.0.0.1:8000 [--isolation]
 *
 * Plays Supabase and the model service itself, on port 19099, so nothing
 * leaves the machine. `--isolation` adds what only the Docker image can show:
 * separate Unix users, no sudo, no host secrets. `.github/workflows/
 * agent-access.yml` runs it against the image.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import process from "node:process";
import { WebSocket } from "ws";

const base = (process.argv[2] ?? "http://127.0.0.1:8000").replace(/\/$/, "");
const isolation = process.argv.includes("--isolation");
const FAKE_PORT = 19099;
const OLD_KEY = process.env.SMOKE_OLD_KEY ?? "old-shared-session-key";
const REPLY = "SMOKE-REPLY-OK";
/** Every secret the workflow plants on the host starts with this. */
const PLANTED = "planted-host-secret";

const PEOPLE = {
  ana: "11111111-1111-4111-8111-111111111111",
  ben: "22222222-2222-4222-8222-222222222222",
};
const tokenFor = (name) =>
  `h.${Buffer.from(
    JSON.stringify({ name, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString("base64url")}.s`;

function startFakes() {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const json = (status, value) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url === "/auth/v1/user") {
        const claims = (req.headers.authorization ?? "").split(".")[1] ?? "";
        let name;
        try {
          ({ name } = JSON.parse(Buffer.from(claims, "base64url")));
        } catch {
          /* refused below */
        }
        if (!PEOPLE[name]) return json(401, {});
        return json(200, {
          id: PEOPLE[name],
          email: `${name}@example.com`,
          email_confirmed_at: "2026-01-01T00:00:00Z",
        });
      }
      if (req.url.endsWith("/chat/completions")) {
        return json(200, {
          id: "1",
          object: "chat.completion",
          created: 1,
          model: JSON.parse(body).model,
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: REPLY },
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        });
      }
      return json(404, {});
    });
  });
  return new Promise((resolve) => {
    server.listen(FAKE_PORT, "127.0.0.1", () => resolve(server));
  });
}

async function call(name, method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(name ? { Authorization: `Bearer ${tokenFor(name)}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, text };
}

async function waitUntilReady(name) {
  const deadline = Date.now() + 240_000;
  let last;
  while (Date.now() < deadline) {
    last = await call(name, "GET", "/server_info").catch((error) => ({
      status: 0,
      text: error.message,
    }));
    if (last.status === 200) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 3000);
    });
  }
  throw new Error(
    `${name}'s stack never answered: ${last.status} ${last.text}`,
  );
}

async function shell(name, command, timeout = 20) {
  const answer = await call(name, "POST", "/api/bash/execute_bash_command", {
    command,
    timeout,
  });
  assert.equal(answer.status, 200, answer.text);
  const result = JSON.parse(answer.text);
  return {
    code: result.exit_code,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

async function check(what, run) {
  try {
    await run();
    console.log(`ok   ${what}`);
  } catch (error) {
    console.error(`FAIL ${what}\n     ${error.message}`);
    process.exitCode = 1;
  }
}

/** A whole chat: start it, listen on the socket, read the model's answer. */
async function chat(name) {
  const home = (await shell(name, "echo $HOME")).output.trim();
  const created = await call(name, "POST", "/api/conversations", {
    workspace: { working_dir: `${home}/smoke` },
    agent: {
      kind: "Agent",
      llm: {
        model: "openai/smoke",
        base_url: `http://127.0.0.1:${FAKE_PORT}/v1`,
        api_key: "none",
      },
      tools: [],
    },
    initial_message: {
      role: "user",
      content: [{ type: "text", text: "hello" }],
      run: true,
    },
  });
  assert.ok([200, 201].includes(created.status), created.text);
  const { id } = JSON.parse(created.text);
  const socket = new WebSocket(
    `${base.replace(/^http/, "ws")}/sockets/events/${id}?resend_mode=all`,
  );
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("no reply on the socket in 60 s")),
      60_000,
    );
    socket.on("open", () =>
      socket.send(
        JSON.stringify({ type: "auth", session_api_key: tokenFor(name) }),
      ),
    );
    socket.on("message", (data) => {
      if (String(data).includes(REPLY)) {
        clearTimeout(timer);
        resolve();
      }
    });
    socket.on("close", (code) => reject(new Error(`socket closed ${code}`)));
    socket.on("error", reject);
  }).finally(() => socket.terminate());
  return id;
}

const closeCode = (path, first) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(base.replace(/^http/, "ws") + path);
    socket.on("open", () => socket.send(JSON.stringify(first)));
    socket.on("close", resolve);
    socket.on("error", reject);
  });

const fakes = await startFakes();
await Promise.all([
  waitUntilReady("ana"),
  ...(isolation ? [waitUntilReady("ben")] : []),
]);

await check("a visitor and the old shared key get 401", async () => {
  for (const path of ["/api/settings", "/server_info", "/api/automation/v1"]) {
    for (const headers of [{}, { "X-Session-API-Key": OLD_KEY }]) {
      const { status } = await fetch(base + path, { headers });
      assert.equal(status, 401, path);
    }
  }
});
let conversation;
await check("a signed-in person can chat over the socket", async () => {
  conversation = await chat("ana");
});
await check("the old shared key cannot listen to that chat", async () => {
  const code = await closeCode(`/sockets/events/${conversation}`, {
    type: "auth",
    session_api_key: OLD_KEY,
  });
  assert.equal(code, 4001);
});

if (isolation) {
  await check("another person cannot see the chat", async () => {
    const { text } = await call(
      "ben",
      "GET",
      `/api/conversations?ids=${conversation}`,
    );
    assert.deepEqual(JSON.parse(text), [null]);
  });
  await check("automations work for each person", async () => {
    const { status, text } = await call("ben", "GET", "/api/automation/v1");
    assert.equal(status, 200, text);
  });
  await check(
    "a person can open their agent's app, others cannot",
    async () => {
      const port = 8765;
      // One app bound to IPv4 only and one to IPv6 only, on the same port.
      for (const [name, host] of [
        ["ana", "127.0.0.1"],
        ["ben", "::1"],
      ]) {
        await shell(
          name,
          `mkdir -p ~/app && cd ~/app && echo "app of ${name}" > index.html && (setsid python3 -m http.server ${port} --bind ${host} > /dev/null 2>&1 &) ; sleep 2`,
        );
      }
      for (const name of ["ana", "ben"]) {
        const asked = await call(name, "POST", "/api/neo-preview", {
          port,
          path: "/index.html",
        });
        assert.equal(asked.status, 200, asked.text);
        const opened = await fetch(base + JSON.parse(asked.text).path, {
          redirect: "manual",
        });
        assert.equal(opened.headers.get("location"), "/index.html");
        const Cookie = opened.headers.get("set-cookie").split(";")[0];
        const page = await fetch(`${base}/index.html`, { headers: { Cookie } });
        assert.equal((await page.text()).trim(), `app of ${name}`);
      }
      await shell("ana", "pkill -f http.server; sleep 1");
      const gone = await call("ana", "POST", "/api/neo-preview", { port });
      assert.equal(gone.status, 409, gone.text);
    },
  );
  // What tools/neodevex_terminal_commands.py relies on: tmux takes a last ";"
  // for the end of its own command, and one backslash saves it.
  await check("a command's last semicolon gets through tmux", async () => {
    const { output } = await shell(
      "ana",
      String.raw`tmux -L semi new-session -d -x 200 "bash --norc"; sleep 1
tmux -L semi send-keys -l 'find /dev/null -exec echo got {} \\;'
tmux -L semi send-keys Enter; sleep 1
tmux -L semi capture-pane -p; tmux -L semi kill-server`,
    );
    assert.match(output, /^got \/dev\/null$/m);
  });
  // Memory that fills over seconds, as in a test run, is what froze the live
  // server; Neo's guard has to stop it (the workflow reads its log line). One
  // grab after the other is faster than any guard: there the kernel must pick
  // the command, not a server.
  for (const [pace, pause] of [
    ["slowly", "time.sleep(0.02)"],
    ["at once", "None"],
  ]) {
    await check(
      `a command that eats all memory ${pace} stops, not the server`,
      async () => {
        const { code, output } = await shell(
          "ana",
          `python3 -c 'import time; list(iter(lambda: (${pause}, b"x" * 20_000_000), None))'`,
          // The test machine has far more memory to fill than the live one.
          150,
        );
        assert.equal(code, 137, output);
        for (const name of ["ana", "ben"]) {
          const { status } = await call(name, "GET", "/server_info");
          assert.equal(status, 200, `${name} lost their server`);
        }
      },
    );
  }
  await check("each person's agent is its own user, without root", async () => {
    const ids = [];
    for (const name of ["ana", "ben"]) {
      const uid = Number((await shell(name, "id -u")).output.trim());
      assert.ok(uid > 20_000, `uid ${uid}`);
      ids.push(uid);
      assert.notEqual((await shell(name, "sudo -n true")).code, 0);
      const status = await shell(name, "cat /proc/self/status");
      assert.match(status.output, /NoNewPrivs:\s+1/);
      assert.match(status.output, /CapBnd:\s+0+\n/);
    }
    assert.notEqual(ids[0], ids[1]);
  });
  await check("no host secret is readable by an agent", async () => {
    const { output } = await shell(
      "ana",
      "env; cat /proc/*/environ /proc/*/cmdline 2>/dev/null | tr '\\0' '\\n'",
    );
    assert.ok(output.includes("HOME="));
    assert.ok(!output.includes(PLANTED), "a planted host secret was readable");
    assert.ok(!output.includes(OLD_KEY), "the old key was readable");
  });
  await check("nor are other people's files and keys", async () => {
    const benHome = (await shell("ben", "echo $HOME")).output.trim();
    await shell("ben", "echo private > ~/note.txt");
    const benKey = (
      await shell(
        "ben",
        "cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | sed -n 's/^LOCAL_BACKEND_API_KEY=//p' | head -1",
      )
    ).output.trim();
    for (const command of [
      `cat ${benHome}/note.txt`,
      `ls ${benHome}`,
      "ls /home/openhands/.openhands/tenants",
      "cat /home/openhands/.openhands/tenants/registry.json",
      "ls /home/openhands/.openhands/agent-canvas",
      'curl -sS --unix-socket /run/neo/supervisor.sock -d \'{"command":"list"}\' http://x/',
    ]) {
      const { code, output } = await shell("ana", command);
      assert.notEqual(code, 0, `${command}: ${output}`);
    }
    assert.ok(benKey.length > 20, "could not read ben's own key");
    const processes = await shell("ana", "cat /proc/*/cmdline | tr '\\0' ' '");
    assert.ok(!processes.output.includes(benKey), "key in a command line");
  });
  await check(
    "Neo's own servers are not slowed down like commands",
    async () => {
      const { output } = await shell("ana", "sleep 3; ps -eo ni=,args=");
      const servers = output
        .split("\n")
        .filter((line) => /agent-server --port|automation\.app/.test(line));
      assert.ok(servers.length > 1, output);
      for (const line of servers) assert.match(line, /^\s*0 /);
    },
  );
  // Last: it ends ana's agent server.
  await check("a killed agent server comes back by itself", async () => {
    await shell("ana", "pkill -9 -f '[a]gent-server --port'", 5).catch(
      () => {},
    );
    const { status } = await call("ana", "GET", "/server_info").catch(() => ({
      status: 0,
    }));
    assert.notEqual(status, 200, "it was not killed");
    await waitUntilReady("ana");
    assert.equal((await shell("ana", "echo back")).output.trim(), "back");
  });
}

fakes.close();
fakes.closeAllConnections();
