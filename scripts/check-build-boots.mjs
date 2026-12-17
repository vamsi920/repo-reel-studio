/**
 * Opens the built app in a real browser and loads every page's code.
 *
 * Unit tests, types and the build itself all pass on a bundle whose chunks run
 * in the wrong order ("TypeError: h is not a function" while a vendor chunk is
 * evaluated). React Router answers that by reloading the page forever, so
 * users see a spinner and nothing else. It happened on 2026-12-17 and was
 * stopped minutes before the release published it.
 *
 * Usage: node scripts/check-build-boots.mjs [build-dir]
 * Needs Google Chrome, which GitHub's Ubuntu runners have.
 */
import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dir = process.argv[2] ?? "build";
const PORT = 18977;
const ORIGIN = `http://localhost:${PORT}`;
const PARALLEL = 6;

const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL("./static-server.mjs", import.meta.url)),
    "--dir",
    dir,
    "--port",
    String(PORT),
  ],
  { stdio: "ignore" },
);

async function serverIsUp() {
  for (let i = 0; i < 50; i += 1) {
    if (
      await fetch(ORIGIN).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((done) => {
      setTimeout(done, 200);
    });
  }
  throw new Error(`Nothing is served from ${dir}. Run "npm run build" first.`);
}

const problems = [];
let browser;
try {
  await serverIsUp();
  browser = await chromium.launch({ channel: "chrome" });

  // The whole app, once: the sign-in page is the first thing a visitor needs.
  const page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(`/login: ${error.message}`));
  await page.goto(`${ORIGIN}/login`);
  await page
    .waitForFunction(() => document.body.innerText.trim().length > 20, null, {
      timeout: 20_000,
    })
    .catch(() => problems.push("/login: nothing on the page after 20 s"));
  const routes = await page.evaluate(() =>
    Object.values(window.__reactRouterManifest.routes).map((route) => [
      route.id,
      route.module,
    ]),
  );
  await page.close();

  // Every page's code, each in a fresh document: what ran before decides
  // whether a chunk finds its helpers.
  const queue = [...routes];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [id, module] = next;
        const tab = await browser.newPage();
        await tab.route(`${ORIGIN}/blank`, (route) =>
          route.fulfill({ contentType: "text/html", body: "<html></html>" }),
        );
        await tab.goto(`${ORIGIN}/blank`);
        const error = await tab.evaluate(
          (url) =>
            import(url).then(
              () => null,
              (reason) => String(reason),
            ),
          module,
        );
        if (error) problems.push(`${id}: ${error}`);
        await tab.close();
      }
    }),
  );
  console.log(`Loaded the code of ${routes.length} pages.`);
} finally {
  await browser?.close();
  server.kill();
}

if (problems.length > 0) {
  console.error(`The built app does not start:\n  ${problems.join("\n  ")}`);
  process.exitCode = 1;
}
