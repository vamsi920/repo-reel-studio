import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, NavLink, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

import { keepActiveTabVisible } from "#/utils/keep-active-tab-visible";

/** A row 300px wide whose tabs are 100px each: the fifth starts at 400px. */
function layOutRow(row: HTMLElement) {
  Object.defineProperty(row, "clientWidth", { value: 300 });
  Array.from(row.children).forEach((tab, index) => {
    Object.defineProperty(tab, "offsetLeft", { value: index * 100 });
    Object.defineProperty(tab, "offsetWidth", { value: 100 });
  });
}

const TABS = ["a", "b", "c", "d", "e"];

function LinkRow() {
  return (
    <nav
      data-testid="row"
      ref={(row) => {
        if (row) layOutRow(row);
        return keepActiveTabVisible(row);
      }}
    >
      {TABS.map((tab) => (
        <NavLink key={tab} to={`/${tab}`}>
          {tab}
        </NavLink>
      ))}
    </nav>
  );
}

const renderAt = (path: string) => {
  const router = createMemoryRouter([{ path: "*", Component: LinkRow }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  return router;
};

describe("keepActiveTabVisible", () => {
  it("brings the active tab of a deep link into the visible part of the row", () => {
    renderAt("/e");
    const { scrollLeft } = screen.getByTestId("row");
    expect(scrollLeft).toBeGreaterThanOrEqual(200);
    expect(scrollLeft).toBeLessThanOrEqual(400);
  });

  it("leaves the row alone when the active tab is already visible", () => {
    renderAt("/b");
    expect(screen.getByTestId("row").scrollLeft).toBe(0);
  });

  it("follows a change of page", async () => {
    const router = renderAt("/a");
    await act(() => router.navigate("/e"));
    expect(screen.getByTestId("row").scrollLeft).toBeGreaterThanOrEqual(200);
    await act(async () => fireEvent.click(screen.getByText("a")));
    expect(screen.getByTestId("row").scrollLeft).toBe(0);
  });
});
