import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedCopyNotice } from "@/components/ui/saved-copy-notice";
import { ToastProvider } from "@/lib/toast-context";

function loadWith(serverTiming: { name: string; description: string }[] | undefined) {
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    { serverTiming } as unknown as PerformanceEntry,
  ]);
  render(
    <ToastProvider>
      <SavedCopyNotice />
    </ToastProvider>,
  );
}

describe("SavedCopyNotice", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tells the reader that the page is a saved copy, and from when", () => {
    loadWith([{ name: "saved-copy", description: "Tue, 01 Dec 2026 10:00:00 GMT" }]);
    expect(
      screen.getByText("The connection is not responding. This is a saved copy from Dec 1, 2026."),
    ).toBeInTheDocument();
  });

  it("leaves the date out when it is unknown", () => {
    loadWith([{ name: "saved-copy", description: "" }]);
    expect(
      screen.getByText("The connection is not responding. This is a saved copy."),
    ).toBeInTheDocument();
  });

  it.each([
    ["a normal page load", [{ name: "cdn", description: "" }]],
    ["a browser without Server-Timing", undefined],
  ])("says nothing on %s", (_case, serverTiming) => {
    loadWith(serverTiming);
    expect(screen.queryByText(/saved copy/)).not.toBeInTheDocument();
  });
});
