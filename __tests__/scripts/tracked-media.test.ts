// @vitest-environment node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MEDIA =
  /\.(mp4|mov|webm|gif|wav|mp3|m4a|pdf|docx|pptx|xlsx|zip|png|jpe?g|webp)$/i;

/** Files a build ships. Everything else of these types stays off GitHub. */
const SERVED = /^(icon\.png$|public\/|src\/|electron\/|case-studies\/site\/)/;

describe("tracked files", () => {
  it("contain no media or office files except those a build ships", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], {
      cwd: path.join(__dirname, "../.."),
      encoding: "utf-8",
      maxBuffer: 32 * 1024 * 1024,
    }).split("\0");

    const strays = tracked.filter(
      (file) => MEDIA.test(file) && !SERVED.test(file),
    );

    expect(strays).toEqual([]);
  });
});
