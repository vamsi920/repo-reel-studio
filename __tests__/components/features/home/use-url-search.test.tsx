import { renderHook, waitFor, act } from "@testing-library/react";
import { describe, expect, vi, beforeEach, it, afterEach } from "vitest";
import { useUrlSearch } from "#/components/features/home/git-repo-dropdown/use-url-search";
import GitService from "#/api/git-service/git-service.api";

vi.mock("#/api/git-service/git-service.api", () => ({
  default: {
    searchGitRepositories: vi.fn(),
    getRepositoryBranches: vi.fn(),
  },
}));

const mockSearchGitRepositories = vi.mocked(GitService.searchGitRepositories);
const mockGetRepositoryBranches = vi.mocked(GitService.getRepositoryBranches);

describe("useUrlSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("null/undefined provider guard", () => {
    it("should not call GitService when provider is null", async () => {
      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/owner/repo", null),
      );

      // Wait a tick for the effect to run
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      });

      expect(mockSearchGitRepositories).not.toHaveBeenCalled();
      expect(result.current.urlSearchResults).toEqual([]);
      expect(result.current.isUrlSearchLoading).toBe(false);
    });

    it("should not call GitService when provider is undefined", async () => {
      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/owner/repo", undefined),
      );

      // Wait a tick for the effect to run
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      });

      expect(mockSearchGitRepositories).not.toHaveBeenCalled();
      expect(result.current.urlSearchResults).toEqual([]);
      expect(result.current.isUrlSearchLoading).toBe(false);
    });

    it("should clear results when provider becomes null", async () => {
      mockSearchGitRepositories.mockResolvedValue({
        items: [
          {
            id: "1",
            full_name: "owner/repo",
            git_provider: "github",
            is_public: true,
          },
        ],
        next_page_id: null,
      });

      type TestProps = { inputValue: string; provider: "github" | null };

      const { result, rerender } = renderHook(
        ({ inputValue, provider }: TestProps) =>
          useUrlSearch(inputValue, provider),
        {
          initialProps: {
            inputValue: "https://github.com/owner/repo",
            provider: "github",
          } as TestProps,
        },
      );

      // Wait for initial search to complete
      await waitFor(() => {
        expect(result.current.urlSearchResults).toHaveLength(1);
      });

      // Change provider to null
      rerender({
        inputValue: "https://github.com/owner/repo",
        provider: null,
      });

      // Results should be cleared
      await waitFor(() => {
        expect(result.current.urlSearchResults).toEqual([]);
      });
    });
  });

  describe("URL search behavior", () => {
    it("should call GitService when input is a valid URL and provider is set", async () => {
      mockSearchGitRepositories.mockResolvedValue({
        items: [
          {
            id: "1",
            full_name: "owner/repo",
            git_provider: "github",
            is_public: true,
          },
        ],
        next_page_id: null,
      });

      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/owner/repo", "github"),
      );

      await waitFor(() => {
        expect(mockSearchGitRepositories).toHaveBeenCalledWith(
          "owner/repo",
          "github",
          3,
        );
      });

      await waitFor(() => {
        expect(result.current.urlSearchResults).toHaveLength(1);
        expect(result.current.urlSearchResults[0].full_name).toBe("owner/repo");
      });
    });

    it("should not call GitService when input is not a URL", async () => {
      const { result } = renderHook(() =>
        useUrlSearch("some search query", "github"),
      );

      // Wait a tick for the effect to run
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      });

      expect(mockSearchGitRepositories).not.toHaveBeenCalled();
      expect(result.current.urlSearchResults).toEqual([]);
    });

    it("should not call GitService when URL does not match repo pattern", async () => {
      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/", "github"),
      );

      // Wait a tick for the effect to run
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      });

      expect(mockSearchGitRepositories).not.toHaveBeenCalled();
      expect(result.current.urlSearchResults).toEqual([]);
    });

    it("should handle API errors gracefully", async () => {
      mockSearchGitRepositories.mockRejectedValue(new Error("API Error"));

      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/owner/repo", "github"),
      );

      await waitFor(() => {
        expect(mockSearchGitRepositories).toHaveBeenCalled();
      });

      // Should return empty results on error
      await waitFor(() => {
        expect(result.current.urlSearchResults).toEqual([]);
        expect(result.current.isUrlSearchLoading).toBe(false);
      });
    });

    it("should set loading state correctly during search", async () => {
      let resolveSearch: (value: unknown) => void;
      const searchPromise = new Promise((resolve) => {
        resolveSearch = resolve;
      });

      mockSearchGitRepositories.mockReturnValue(
        searchPromise as Promise<{
          items: [];
          next_page_id: null;
        }>,
      );

      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/owner/repo", "github"),
      );

      // Should be loading
      await waitFor(() => {
        expect(result.current.isUrlSearchLoading).toBe(true);
      });

      // Resolve the search
      await act(async () => {
        resolveSearch!({ items: [], next_page_id: null });
      });

      // Should no longer be loading
      await waitFor(() => {
        expect(result.current.isUrlSearchLoading).toBe(false);
      });
    });
  });

  describe("clear results on non-URL input", () => {
    it("should clear results when input changes from URL to non-URL", async () => {
      mockSearchGitRepositories.mockResolvedValue({
        items: [
          {
            id: "1",
            full_name: "owner/repo",
            git_provider: "github",
            is_public: true,
          },
        ],
        next_page_id: null,
      });

      const { result, rerender } = renderHook(
        ({ inputValue, provider }) => useUrlSearch(inputValue, provider),
        {
          initialProps: {
            inputValue: "https://github.com/owner/repo",
            provider: "github" as const,
          },
        },
      );

      // Wait for initial search to complete
      await waitFor(() => {
        expect(result.current.urlSearchResults).toHaveLength(1);
      });

      // Change to non-URL input
      rerender({
        inputValue: "some search",
        provider: "github" as const,
      });

      // Results should be cleared
      await waitFor(() => {
        expect(result.current.urlSearchResults).toEqual([]);
      });
    });
  });

  describe("a repository the user does not own", () => {
    const branch = (name: string) => ({
      name,
      commit_sha: "abc",
      protected: false,
    });

    it.each([
      "https://github.com/octocat/Hello-World",
      "http://github.com/octocat/Hello-World",
      "https://github.com/octocat/Hello-World.git",
      "https://github.com/octocat/Hello-World/",
      "https://github.com/octocat/Hello-World/tree/test/docs",
      "https://github.com/octocat/Hello-World?tab=readme#top",
      "  https://github.com/octocat/Hello-World ",
      // BF-405: a bare owner/name, as people copy it from a README.
      "octocat/Hello-World",
      " octocat/Hello-World.git ",
    ])("offers the public repository behind %s", async (url) => {
      // The search only covers the user's own repositories.
      mockSearchGitRepositories.mockResolvedValue({
        items: [],
        next_page_id: null,
      });
      mockGetRepositoryBranches.mockResolvedValue({
        items: [branch("feature"), branch("master")],
        next_page_id: null,
      });

      const { result } = renderHook(() => useUrlSearch(url, "github"));

      await waitFor(() => {
        expect(result.current.urlSearchResults).toEqual([
          expect.objectContaining({
            full_name: "octocat/Hello-World",
            git_provider: "github",
            main_branch: "master",
          }),
        ]);
      });
      expect(mockGetRepositoryBranches).toHaveBeenCalledWith(
        "octocat/Hello-World",
        "github",
      );
    });

    it("offers nothing when the repository does not exist", async () => {
      mockSearchGitRepositories.mockResolvedValue({
        items: [],
        next_page_id: null,
      });
      mockGetRepositoryBranches.mockRejectedValue(new Error("404"));

      const { result } = renderHook(() =>
        useUrlSearch("https://github.com/octocat/nope", "github"),
      );

      await waitFor(() => {
        expect(mockGetRepositoryBranches).toHaveBeenCalled();
        expect(result.current.isUrlSearchLoading).toBe(false);
      });
      expect(result.current.urlSearchResults).toEqual([]);
    });

    it("does not look a GitLab URL up on GitHub", async () => {
      const { result } = renderHook(() =>
        useUrlSearch("https://gitlab.com/octocat/Hello-World", "github"),
      );
      await act(async () => {
        await Promise.resolve();
      });

      expect(mockSearchGitRepositories).not.toHaveBeenCalled();
      expect(result.current.urlSearchResults).toEqual([]);
    });
  });

  it("ignores an answer for a URL that has since been replaced", async () => {
    const repo = (full_name: string) => ({
      id: full_name,
      full_name,
      git_provider: "github" as const,
      is_public: true,
    });
    let answerFirst: () => void = () => {};
    mockSearchGitRepositories.mockImplementation((query) =>
      query === "owner/first"
        ? new Promise((resolve) => {
            answerFirst = () =>
              resolve({ items: [repo("owner/first")], next_page_id: null });
          })
        : Promise.resolve({
            items: [repo("owner/second")],
            next_page_id: null,
          }),
    );
    const { result, rerender } = renderHook(
      ({ url }) => useUrlSearch(url, "github"),
      { initialProps: { url: "https://github.com/owner/first" } },
    );

    rerender({ url: "https://github.com/owner/second" });
    await waitFor(() => {
      expect(result.current.urlSearchResults).toHaveLength(1);
    });
    await act(async () => {
      answerFirst();
    });

    expect(result.current.urlSearchResults[0].full_name).toBe("owner/second");
  });

  it("does not look up text that is not an owner/name pair", async () => {
    const { result } = renderHook(() =>
      useUrlSearch("node sample/with space", "github"),
    );

    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    });

    expect(mockGetRepositoryBranches).not.toHaveBeenCalled();
    expect(result.current.urlSearchResults).toEqual([]);
  });
});
