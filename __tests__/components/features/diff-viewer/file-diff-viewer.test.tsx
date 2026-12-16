import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { persistAppearance } from "#/themes/appearance";
import { FileDiffViewer } from "#/components/features/diff-viewer/file-diff-viewer";

const MOCK_DIFF = { original: "old content", modified: "new content" };
const MOCK_MD_DIFF = {
  original: "# Old Heading",
  modified: "# New Heading\n\nSome **bold** text",
};

let mockDiff = MOCK_DIFF;
let mockIsSuccess = true;
let mockIsLoading = false;
let mockIsError = false;
let mockError: unknown = null;
const mockRefetch = vi.fn();
// Content height Monaco reports for the mocked editor(s), settable per test
// so we can exercise the small-diff (auto-fit) and huge-diff (capped) paths.
let mockContentHeight = 380;
// Order in which the mocked Monaco objects were disposed.
let mockDisposals: string[] = [];

vi.mock("#/hooks/query/use-unified-git-diff", () => ({
  useUnifiedGitDiff: () => ({
    data: mockDiff,
    isLoading: mockIsLoading,
    isSuccess: mockIsSuccess,
    isRefetching: false,
    isError: mockIsError,
    error: mockError,
    refetch: mockRefetch,
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  DiffEditor: (props: Record<string, unknown>) => {
    const onMount = props.onMount as ((editor: unknown) => void) | undefined;
    useEffect(() => {
      let onInnerEditorDispose = () => {};
      const fakeSubEditor = {
        getContentHeight: () => mockContentHeight,
        onDidContentSizeChange: () => {},
      };
      const models = {
        original: { dispose: () => mockDisposals.push("original") },
        modified: { dispose: () => mockDisposals.push("modified") },
      };
      onMount?.({
        getModel: () => models,
        getOriginalEditor: () => fakeSubEditor,
        getModifiedEditor: () => ({
          ...fakeSubEditor,
          onDidDispose: (listener: () => void) => {
            onInnerEditorDispose = listener;
          },
        }),
      });
      // Same order as @monaco-editor/react: the models first unless asked to
      // keep them, then the editor, whose inner editor goes before its
      // "model disposed too early" check does.
      return () => {
        if (!props.keepCurrentOriginalModel) models.original.dispose();
        if (!props.keepCurrentModifiedModel) models.modified.dispose();
        onInnerEditorDispose();
        mockDisposals.push("editor");
      };
    }, []);
    return (
      <div
        data-testid="file-diff-viewer"
        data-original={props.original}
        data-modified={props.modified}
        data-theme={props.theme}
      />
    );
  },
  Editor: (props: Record<string, unknown>) => {
    const onMount = props.onMount as ((editor: unknown) => void) | undefined;
    useEffect(() => {
      onMount?.({
        getContentHeight: () => mockContentHeight,
        onDidContentSizeChange: () => {},
      });
    }, []);
    return <div data-testid="file-single-viewer" data-value={props.value} />;
  },
}));

vi.mock("#/components/features/markdown/markdown-renderer", () => ({
  MarkdownRenderer: ({ content }: { content: string }) => (
    <div data-testid="markdown-renderer">{content}</div>
  ),
}));

const expand = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByTestId("collapse"));
};

describe("FileDiffViewer", () => {
  beforeEach(() => {
    mockDiff = MOCK_DIFF;
    mockIsSuccess = true;
    mockIsLoading = false;
    mockIsError = false;
    mockError = null;
    mockRefetch.mockClear();
    mockDisposals = [];
    mockContentHeight = 380;
  });

  it("starts collapsed with no view mode buttons", () => {
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    expect(screen.queryByTestId("view-mode-old")).not.toBeInTheDocument();
    expect(screen.queryByTestId("view-mode-diff")).not.toBeInTheDocument();
    expect(screen.queryByTestId("view-mode-new")).not.toBeInTheDocument();
  });

  it("shows view mode buttons when expanded", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);

    expect(screen.getByTestId("view-mode-old")).toBeInTheDocument();
    expect(screen.getByTestId("view-mode-diff")).toBeInTheDocument();
    expect(screen.getByTestId("view-mode-new")).toBeInTheDocument();
  });

  it("disposes the diff models only after the diff editor is gone", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<FileDiffViewer path="src/index.ts" type="M" />);
    await expand(user);

    unmount();

    await waitFor(() =>
      expect(mockDisposals).toEqual(["editor", "original", "modified"]),
    );
  });

  it("shows diff editor by default when expanded", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);

    expect(screen.getByTestId("file-diff-viewer")).toBeInTheDocument();
    expect(screen.queryByTestId("file-single-viewer")).not.toBeInTheDocument();
  });

  it("colors the diff for the light or dark look of the app", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);
    await user.click(screen.getByTestId("collapse"));
    const themeOf = () =>
      screen.getByTestId("file-diff-viewer").getAttribute("data-theme");

    act(() => persistAppearance("light"));
    const light = themeOf();
    act(() => persistAppearance("dark"));
    const dark = themeOf();
    act(() => persistAppearance("light"));

    expect(light).not.toBe(dark);
  });

  it("switches to single editor on 'new' mode", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-new"));

    expect(screen.getByTestId("file-single-viewer")).toBeInTheDocument();
    expect(screen.getByTestId("file-single-viewer")).toHaveAttribute(
      "data-value",
      "new content",
    );
    expect(screen.queryByTestId("file-diff-viewer")).not.toBeInTheDocument();
  });

  it("switches to single editor on 'old' mode", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-old"));

    expect(screen.getByTestId("file-single-viewer")).toBeInTheDocument();
    expect(screen.getByTestId("file-single-viewer")).toHaveAttribute(
      "data-value",
      "old content",
    );
  });

  it("returns to diff editor when switching back to 'diff' mode", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-new"));
    await user.click(screen.getByTestId("view-mode-diff"));

    expect(screen.getByTestId("file-diff-viewer")).toBeInTheDocument();
    expect(screen.queryByTestId("file-single-viewer")).not.toBeInTheDocument();
  });

  it("renders markdown preview for .md files in 'new' mode", async () => {
    mockDiff = MOCK_MD_DIFF;
    const user = userEvent.setup();
    render(<FileDiffViewer path="README.md" type="M" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-new"));

    expect(screen.getByTestId("markdown-preview")).toBeInTheDocument();
    expect(screen.getByTestId("markdown-renderer")).toHaveTextContent(
      /New Heading/,
    );
    expect(screen.getByTestId("markdown-renderer")).toHaveTextContent(/bold/);
    expect(screen.queryByTestId("file-single-viewer")).not.toBeInTheDocument();
  });

  it("renders markdown preview for .md files in 'old' mode", async () => {
    mockDiff = MOCK_MD_DIFF;
    const user = userEvent.setup();
    render(<FileDiffViewer path="README.md" type="M" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-old"));

    expect(screen.getByTestId("markdown-renderer")).toHaveTextContent(
      MOCK_MD_DIFF.original,
    );
  });

  it("shows diff editor for .md files in 'diff' mode", async () => {
    mockDiff = MOCK_MD_DIFF;
    const user = userEvent.setup();
    render(<FileDiffViewer path="README.md" type="M" />);

    await expand(user);

    expect(screen.getByTestId("file-diff-viewer")).toBeInTheDocument();
    expect(screen.queryByTestId("markdown-preview")).not.toBeInTheDocument();
  });

  it("renders a 'file deleted' placeholder when expanded for a deleted file", async () => {
    // Simulate the hook short-circuiting the API call for deleted files.
    mockDiff = undefined as unknown as typeof MOCK_DIFF;
    mockIsSuccess = false;
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/removed.ts" type="D" />);

    await expand(user);

    expect(screen.getByTestId("file-deleted-message")).toBeInTheDocument();
    expect(screen.queryByTestId("file-diff-viewer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("file-single-viewer")).not.toBeInTheDocument();
    // View-mode toolbar should not render for deleted files since there is
    // nothing to switch between.
    expect(screen.queryByTestId("view-mode-old")).not.toBeInTheDocument();
    expect(screen.queryByTestId("view-mode-diff")).not.toBeInTheDocument();
    expect(screen.queryByTestId("view-mode-new")).not.toBeInTheDocument();
  });

  it("shows a retryable error message instead of a blank row when the diff fails to load", async () => {
    mockDiff = undefined as unknown as typeof MOCK_DIFF;
    mockIsSuccess = false;
    mockIsError = true;
    mockError = new Error("Request failed with status code 400");
    const user = userEvent.setup();
    render(<FileDiffViewer path="dangling.txt" type="M" />);

    await expand(user);

    expect(screen.getByTestId("file-diff-viewer-error")).toBeInTheDocument();
    expect(screen.queryByTestId("file-diff-viewer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("file-single-viewer")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("file-diff-viewer-retry"));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("renders a deleted file's diff content in commit mode instead of the placeholder", async () => {
    // Arrange — in per-commit mode both sides come from git objects, so a
    // deleted file has real content to show (original vs empty).
    mockDiff = { original: "old content", modified: "" };
    const user = userEvent.setup();
    render(
      <FileDiffViewer path="src/removed.ts" type="D" commit={"a".repeat(40)} />,
    );

    // Act
    await expand(user);

    // Assert
    expect(
      screen.queryByTestId("file-deleted-message"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("file-diff-viewer")).toBeInTheDocument();
  });

  it("reflects the active view mode via aria-pressed on the toggle buttons", async () => {
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);

    expect(screen.getByTestId("view-mode-diff")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("view-mode-old")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(screen.getByTestId("view-mode-old"));

    expect(screen.getByTestId("view-mode-old")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("view-mode-diff")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("sizes the editor container to fit a small diff's content", async () => {
    mockContentHeight = 380;
    const user = userEvent.setup();
    render(<FileDiffViewer path="src/index.ts" type="M" />);

    await expand(user);

    expect(screen.getByTestId("editor-container")).toHaveStyle({
      "--editor-height": "400px",
    });
  });

  it("caps the editor container height for a huge diff instead of growing to fit every line", async () => {
    // Regression test: Monaco used to be sized to the full content height,
    // so a 78,000-line added file rendered one DOM row per line and froze
    // the page. The container must stay capped so Monaco keeps scrolling
    // (and virtualizing rows) internally instead.
    mockContentHeight = 1_404_085;
    const user = userEvent.setup();
    render(<FileDiffViewer path="big.json" type="A" />);

    await expand(user);

    expect(screen.getByTestId("editor-container")).toHaveStyle({
      "--editor-height": "600px",
    });
  });

  it("caps the single-editor container height for a huge file", async () => {
    mockContentHeight = 1_404_085;
    const user = userEvent.setup();
    render(<FileDiffViewer path="big.json" type="A" />);

    await expand(user);
    await user.click(screen.getByTestId("view-mode-new"));

    expect(screen.getByTestId("editor-container")).toHaveStyle({
      "--editor-height": "600px",
    });
  });
});
