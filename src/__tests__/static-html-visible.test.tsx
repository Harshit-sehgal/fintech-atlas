import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { BookmarksProvider } from "@/lib/bookmarks-context";
import { ToastProvider } from "@/lib/toast-context";
import CALCULATORS from "@/data/calculator-config";
import CompanyPage from "@/app/companies/[id]/page";
import ComparePageClient from "@/app/compare/compare-client";
import FeeCalculatorPageClient from "@/app/tools/calculator/calculator-client";
import CalculatorsClient from "@/app/tools/calculators/calculators-client";
import MatchmakerQuizPageClient from "@/app/tools/matchmaker/matchmaker-client";
import RemittanceCalculatorPageClient from "@/app/tools/remittance/remittance-client";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
}));

// The export ships whatever these components render on the server. A hidden
// animation start state there keeps the content invisible until the JS has
// loaded and hydrated. FCP and LCP do not report it, so it is pinned here.
const pages: [name: string, content: string, element: () => ReactElement | Promise<ReactElement>][] = [
  ["company profile", "Company profile", () => CompanyPage({ params: Promise.resolve({ id: "stripe" }) })],
  ["compare", "Key differences", () => <ComparePageClient />],
  ["fee calculator", "Effective", () => <FeeCalculatorPageClient />],
  ["calculators", CALCULATORS[0].tagline, () => <CalculatorsClient />],
  ["matchmaker", "Who are you or what is your business?", () => <MatchmakerQuizPageClient />],
  ["remittance", "Highest illustrative payout", () => <RemittanceCalculatorPageClient />],
];

describe("server-rendered main content is visible without JS", () => {
  it.each(pages)("%s has no opacity:0 start state", async (_name, content, element) => {
    const html = renderToString(
      <ToastProvider>
        <BookmarksProvider>{await element()}</BookmarksProvider>
      </ToastProvider>,
    );
    expect(html).toContain(content);
    expect(html).not.toMatch(/style="(?:[^"]*;)?opacity:0[;"]/);
  });
});
