import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@openhands/typescript-client";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import EventService from "#/api/event-service/event-service.api";
import { callCloudProxy } from "#/api/cloud/proxy";
import type { Backend } from "#/api/backend-registry/types";

vi.mock("#/api/cloud/proxy", () => ({
  callCloudProxy: vi.fn(),
}));

const cloudBackend: Backend = {
  id: "cloud-1",
  name: "Production",
  host: "https://app.all-hands.dev",
  apiKey: "cloud-key",
  kind: "cloud",
};

beforeEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
  setRegisteredBackends([cloudBackend]);
  setActiveSelection({ backendId: cloudBackend.id, orgId: "org-1" });
  vi.mocked(callCloudProxy).mockReset();
  vi.mocked(callCloudProxy).mockResolvedValue({
    items: [],
    next_page_id: null,
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
  vi.restoreAllMocks();
});

describe("EventService.searchEvents — cloud branch (break-fix)", () => {
  it("surfaces a 401 on the initial history load instead of reporting an empty conversation", async () => {
    // Arrange: the Cloud session expired. The initial tail load always sends
    // sort_order, so it takes the "pagination filters unsupported" fallback.
    vi.mocked(callCloudProxy).mockRejectedValueOnce(
      new HttpError(401, "Unauthorized"),
    );

    // Act
    const call = EventService.searchEvents("conv-1", null, null, {
      limit: 50,
      sortOrder: "TIMESTAMP_DESC",
    });

    // Assert
    await expect(call).rejects.toMatchObject({ status: 401 });
  });

  it("encodes the conversation id so a crafted id cannot retarget the Cloud API path", async () => {
    // Arrange: route params are decoded, so a link can carry "/" and "..".
    const craftedId = "../../keys/current?x=";

    // Act
    await EventService.searchEvents(craftedId, null, null, { limit: 50 });

    // Assert
    const { path } = vi.mocked(callCloudProxy).mock.calls[0][0];
    expect(path).toBe(
      `/api/v1/conversation/${encodeURIComponent(craftedId)}/events/search?limit=50`,
    );
  });
});
