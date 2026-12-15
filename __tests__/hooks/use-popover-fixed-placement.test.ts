import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePopoverFixedPlacement } from "#/hooks/use-popover-fixed-placement";

afterEach(() => vi.unstubAllGlobals());

const boxFor = (triggerTop: number) => {
  vi.stubGlobal("innerHeight", 720);
  const trigger = document.createElement("button");
  trigger.getBoundingClientRect = () =>
    ({ top: triggerTop, bottom: triggerTop + 24, right: 250 }) as DOMRect;
  const ref = { current: trigger };
  return renderHook(() =>
    usePopoverFixedPlacement(ref, { open: true, enabled: true }),
  ).result.current;
};

it("opens below its trigger, or above when the menu would leave the screen", () => {
  expect(boxFor(100)).toMatchObject({ top: 128 });
  expect(boxFor(620)).toMatchObject({ bottom: 104 });
  expect(boxFor(620)).not.toHaveProperty("top");
});
