import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearTutorialCache,
  getCachedTutorial,
  runTutorialBuild,
  setCachedTutorial,
} from "#/lib/kt-video/tutorial-cache";
import { synthesizeBeats } from "#/lib/kt-video/tts";
import type { KtTutorial, TutorialBeat } from "#/lib/kt-video/tutorial-types";

const BEAT: TutorialBeat = {
  id: "c1-b1",
  narration: "Welcome to the walkthrough.",
  visual: { kind: "title", heading: "Welcome" },
  startFrame: 0,
  durationInFrames: 0,
};

describe("tutorial cache eviction", () => {
  const live = new Set<string>();

  beforeEach(() => {
    let counter = 0;
    vi.stubEnv("VITE_GOOGLE_TTS_API_KEY", "test-key");
    vi.stubGlobal("Audio", undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ audioContent: btoa("mp3") })),
    );
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      counter += 1;
      live.add(`blob:${counter}`);
      return `blob:${counter}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      live.delete(url);
    });
  });

  afterEach(() => {
    clearTutorialCache();
    live.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("gives a rebuilt tutorial playable audio after its first copy was evicted", async () => {
    // Arrange: watch one tutorial, then enough others to push it out.
    const first = await synthesizeBeats([BEAT]);
    setCachedTutorial("first", { audio: first.clips } as KtTutorial);
    for (let i = 0; i < 12; i += 1) {
      setCachedTutorial(`other-${i}`, {} as KtTutorial);
    }

    // Act: open the first one again.
    const again = await synthesizeBeats([BEAT]);

    // Assert
    expect(live.has(again.clips[BEAT.id].url)).toBe(true);
  });
});

// @spec KT-STALL — leaving Watch KT mid-build and coming back joins the build
describe("runTutorialBuild", () => {
  afterEach(() => clearTutorialCache());

  const tutorialNamed = (title: string) =>
    ({ title, chapters: [], audio: {} }) as unknown as KtTutorial;

  it("lets a page that comes back mid-build join it instead of starting another", async () => {
    // Arrange
    let report: (progress: string) => void = () => {};
    let finish: (tutorial: KtTutorial) => void = () => {};
    const start = vi.fn(
      (onProgress: (progress: string) => void) =>
        new Promise<KtTutorial>((resolve) => {
          report = onProgress;
          finish = resolve;
        }),
    );
    const firstPage = vi.fn();
    const returningPage = vi.fn();

    // Act
    const first = runTutorialBuild("repo::page::sha", start, firstPage);
    report("writing 2 of 5");
    const joined = runTutorialBuild("repo::page::sha", start, returningPage);
    report("writing 3 of 5");
    finish(tutorialNamed("Overview"));

    // Assert
    expect(start).toHaveBeenCalledTimes(1);
    expect(returningPage.mock.calls).toEqual([
      ["writing 2 of 5"],
      ["writing 3 of 5"],
    ]);
    await expect(joined).resolves.toBe(await first);
    expect(getCachedTutorial("repo::page::sha")).toBe(await first);
  });

  it("starts again after a build failed", async () => {
    // Arrange
    const start = vi
      .fn()
      .mockRejectedValueOnce(new Error("model down"))
      .mockResolvedValueOnce(tutorialNamed("Overview"));

    // Act
    await expect(runTutorialBuild("k", start, vi.fn())).rejects.toThrow(
      "model down",
    );
    const retried = await runTutorialBuild("k", start, vi.fn());

    // Assert
    expect(start).toHaveBeenCalledTimes(2);
    expect(retried).toMatchObject({ title: "Overview" });
  });
});
