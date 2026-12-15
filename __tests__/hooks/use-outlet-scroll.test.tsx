import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  Link,
  Outlet,
  RouterProvider,
} from "react-router";
import { describe, expect, it } from "vitest";

import { useOutletScroll } from "#/hooks/use-outlet-scroll";

function Layout() {
  const { ref, onScroll } = useOutletScroll();
  return (
    <div data-testid="outlet" ref={ref} onScroll={onScroll}>
      <Outlet />
    </div>
  );
}

const renderApp = () => {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        Component: Layout,
        children: [
          { path: "list", element: <Link to="/page">open</Link> },
          { path: "page", element: <Link to="/page?view=watch">watch</Link> },
        ],
      },
    ],
    { initialEntries: ["/list"] },
  );
  render(<RouterProvider router={router} />);
  return { router, outlet: screen.getByTestId("outlet") };
};

const scrollTo = (element: HTMLElement, top: number) => {
  element.scrollTop = top;
  fireEvent.scroll(element);
};

describe("useOutletScroll", () => {
  it("opens a new page at the top and returns to the old place on Back", async () => {
    const { router, outlet } = renderApp();
    scrollTo(outlet, 788);

    await act(async () => fireEvent.click(screen.getByText("open")));
    expect(outlet.scrollTop).toBe(0);

    await act(() => router.navigate(-1));
    expect(outlet.scrollTop).toBe(788);
  });

  it("stays put when only the query changes", async () => {
    const { router, outlet } = renderApp();
    await act(() => router.navigate("/page"));
    scrollTo(outlet, 300);

    await act(async () => fireEvent.click(screen.getByText("watch")));

    expect(outlet.scrollTop).toBe(300);
  });
});
