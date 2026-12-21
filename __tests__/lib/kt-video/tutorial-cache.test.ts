import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearTutorialCache,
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
