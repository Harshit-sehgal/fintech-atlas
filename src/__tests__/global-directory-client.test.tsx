import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalDirectoryClient } from "@/app/global-directory/client";
import {
  globalDirectoryCategoryNames as categories,
  globalDirectoryClusterNames as clusters,
  globalDirectorySummaries as rows,
} from "@/generated/global-directory-summaries";
import { fuzzyMatchAny } from "@/lib/fuzzy";
import { downloadCsv } from "@/lib/share";
import { cancelPendingFilterWrites } from "@/lib/url-filters";

vi.mock("@/lib/share", () => ({ downloadCsv: vi.fn() }));

const matching = (q: string) =>
  rows.filter((r) => fuzzyMatchAny([r[1], categories[r[2]] ?? "", clusters[r[3]] ?? ""], q));
// Not a role query: computing roles for hundreds of rows takes seconds in jsdom.
const links = (root: ParentNode = document) => [...root.querySelectorAll("li a")];
const type = (q: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: q } });
const usRows = (q: string) => matching(q).filter((r) => clusters[r[3]].endsWith("United States"));

/** Mounts the page and lets it read the address bar (a zero-delay timer). */
async function mount(search = "") {
  window.history.replaceState(null, "", `/global-directory/${search}`);
  render(<GlobalDirectoryClient />);
  await act(() => new Promise((r) => setTimeout(r, 5)));
}

describe("GlobalDirectoryClient search", () => {
  beforeEach(() => {
    cancelPendingFilterWrites();
    vi.mocked(downloadCsv).mockClear();
  });

  it("bounds the rows of a broad search but reports and exports every match", async () => {
    await mount();
    type("p");
    const expected = matching("p");
    expect(expected.length).toBeGreaterThan(1000);
    expect(links()).toHaveLength(60);
    expect(screen.getByText(expected.length.toLocaleString())).toBeInTheDocument();
    expect(screen.getByText(/best 60 shown/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const exported = vi.mocked(downloadCsv).mock.calls[0][1].slice(1).map((r) => r[0]);
    expect([...exported].sort()).toEqual(expected.map((r) => r[1]).sort());
  });

  it("lists every match of a country through its See all control", async () => {
    await mount("?q=p");
    const us = usRows("p");
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`United States.*See all ${us.length}`) }));
    const button = screen.getByRole("button", { name: /United States.*Show less/ });
    expect(button).toHaveAttribute("aria-expanded", "true");
    const group = button.parentElement!;
    await waitFor(() => expect(links(group)).toHaveLength(us.length));
    expect(links(group).map((a) => a.getAttribute("href"))).toEqual(
      us.map((r) => `/global-directory/${r[0]}`),
    );
  });

  it.each(["region", "industry"])("keeps every match reachable by %s", async (axis) => {
    await mount(`?q=payments&by=${axis}`);
    // Open every closed control until none is left, as a reader could.
    for (let guard = 0; guard < 400; guard++) {
      const closed = screen
        .getAllByRole("button")
        .find((b) => b.getAttribute("aria-expanded") === "false");
      if (!closed) break;
      fireEvent.click(closed);
    }
    await waitFor(() =>
      expect(new Set(links().map((a) => a.getAttribute("href")))).toEqual(
        new Set(matching("payments").map((r) => `/global-directory/${r[0]}`)),
      ),
    );
  }, 30_000);

  it("shows every match at once on request, and starts small again for the next query", async () => {
    await mount("?q=payments");
    const expected = matching("payments");
    fireEvent.click(screen.getByRole("button", { name: `Show all ${expected.length} matches` }));
    await waitFor(() => expect(links()).toHaveLength(expected.length));
    expect(screen.queryByRole("button", { name: /See all|Show all/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/best 60 shown/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show best 60" }));
    expect(links()).toHaveLength(60);
    fireEvent.click(screen.getByRole("button", { name: /Show all/ }));
    type("p");
    expect(links()).toHaveLength(60);
  });

  it("records a query typed before the address bar was read", async () => {
    window.history.replaceState(null, "", "/global-directory/");
    render(<GlobalDirectoryClient />);
    type("p");
    await waitFor(() => expect(window.location.search).toBe("?q=p"));
  });

  it("shows an exact name straight away, wherever its region sits in the list", async () => {
    await mount();
    const last = rows.filter((r) => r[1].length > 5).at(-1)!;
    type(last[1]);
    expect(links().map((a) => a.getAttribute("href"))).toContain(`/global-directory/${last[0]}`);
  });

  it("shows all matches, with nothing collapsed, when they fit", async () => {
    await mount("?q=stripe");
    expect(links()).toHaveLength(matching("stripe").length);
    expect(screen.queryByText(/See all/)).not.toBeInTheDocument();
  });

  it("starts over when the query changes and returns to browsing when cleared", async () => {
    await mount("?q=p");
    fireEvent.click(screen.getByRole("button", { name: /United States.*See all/ }));
    type("pa");
    expect(links()).toHaveLength(60);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(links()).toHaveLength(0);
    expect(screen.getByText(`${rows.length.toLocaleString()} companies`)).toBeInTheDocument();
  });

  it("offers a way back from a search with no match", async () => {
    await mount("?q=zzzzqqqq");
    fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText(/\d+ regions/)).toBeInTheDocument();
  });

  it("opens a browsed country completely", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /NORTH AMERICA/ }));
    const all = rows.filter((r) => clusters[r[3]].endsWith("United States"));
    fireEvent.click(screen.getByRole("button", { name: /United States/ }));
    await waitFor(() => expect(links()).toHaveLength(all.length));
  });

  it("opens a browsed industry that is too small to need See all", async () => {
    await mount("?by=industry");
    const small = categories.findIndex((_, i) => rows.filter((r) => r[2] === i).length === 1);
    const button = screen.getAllByRole("button").find((b) => b.textContent === `▸${categories[small]}1`)!;
    fireEvent.click(button);
    expect(links()).toHaveLength(1);
  });
});
