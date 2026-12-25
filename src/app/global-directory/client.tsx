"use client";

import { memo, startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  globalDirectoryClusterNames,
  globalDirectoryCategoryNames,
  globalDirectorySummaries,
} from "@/generated/global-directory-summaries";
import { EmptyState } from "@/components/ui/empty-state";
import { Highlight, MarkerRule } from "@/components/ui/highlight";
import { HighlightedText } from "@/components/ui/highlighted-text";
import { Disclosure } from "@/components/ui/disclosure";
import { groupByCategory, groupDirectory } from "@/lib/directory-groups";
import { createDirectorySearch, pickBest } from "@/lib/directory-search";
import { flagEmoji } from "@/lib/flags";
import { downloadCsv } from "@/lib/share";
import { SITE_URL } from "@/lib/site-config";
import { writeUrlFilters } from "@/lib/url-filters";

/** A browsed group longer than this says how many companies it holds. */
const PREVIEW = 6;
/** Best matches shown at once for a search; every group offers the rest. */
const SEARCH_PREVIEW = 60;
/** Rows added per step when a long group is opened. */
const ROW_CHUNK = 60;
/** Matches added per step once the reader asks for all of them. */
const SHOW_ALL_STEP = 240;

type Axis = "region" | "industry";
type Row = readonly [slug: string, name: string, categoryIndex: number, clusterIndex: number];

function exportCsv(rows: readonly Row[]): void {
  downloadCsv("fintech-atlas-global-directory.csv", [
    ["Name", "Category", "Region and country", "Profile URL"],
    ...rows.map(([slug, name, categoryIndex, clusterIndex]) => [
      name,
      globalDirectoryCategoryNames[categoryIndex] ?? "",
      globalDirectoryClusterNames[clusterIndex] ?? "",
      `${SITE_URL}/global-directory/${slug}`,
    ]),
  ]);
}

export function readGlobalFiltersFromParams(params: URLSearchParams): {
  query: string;
  region: string;
  axis: Axis;
} | null {
  if (!params.has("q") && !params.has("region") && !params.has("by")) return null;
  return {
    query: (params.get("q") ?? "").slice(0, 200),
    region: (params.get("region") ?? "").slice(0, 120),
    axis: params.get("by") === "industry" ? "industry" : "region",
  };
}

/** A dense, Wikipedia-ish company row: link + right-aligned meta. */
const CompanyRow = memo(function CompanyRow({ row, query }: { row: Row; query: string }) {
  const [slug, name, categoryIndex] = row;
  return (
    <li>
      <Link
        href={`/global-directory/${slug}`}
        className="flex items-baseline justify-between gap-3 rounded-sm border-b border-[var(--border-color)] py-1.5 text-sm transition-colors hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-[var(--ring)]"
      >
        <span className="text-[var(--accent)] hover:underline">
          <HighlightedText text={name} query={query} />
        </span>
        <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[var(--muted-text)]">
          <HighlightedText text={globalDirectoryCategoryNames[categoryIndex] ?? ""} query={query} color="green" />
        </span>
      </Link>
    </li>
  );
});

const ROW_GRID = "grid gap-x-8 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3";

function CompanyRows({ rows, query }: { rows: readonly Row[]; query: string }) {
  return rows.map((row) => <CompanyRow key={row[0]} row={row} query={query} />);
}
const RowChunk = memo(CompanyRows);

/**
 * Every row of an opened group. The first chunk paints at once and the rest
 * follow in short steps, so a group of any size opens without a freeze and
 * still ends up complete (browser find and screen readers see every row).
 */
function AllCompanyRows({ rows, query, className = "" }: { rows: readonly Row[]; query: string; className?: string }) {
  const chunks = useMemo(() => {
    const out: Row[][] = [];
    for (let i = 0; i < rows.length; i += ROW_CHUNK) out.push(rows.slice(i, i + ROW_CHUNK));
    return out;
  }, [rows]);
  const [ready, setReady] = useState(1);
  useEffect(() => {
    if (ready >= chunks.length) return;
    // A timer, not a bare transition, so the browser paints between steps.
    const id = window.setTimeout(() => startTransition(() => setReady((n) => n + 1)), 0);
    return () => window.clearTimeout(id);
  }, [ready, chunks.length]);
  return (
    <ul className={`${ROW_GRID} ${className}`} aria-busy={ready < chunks.length || undefined}>
      {chunks.slice(0, ready).map((chunk) => <RowChunk key={chunk[0][0]} rows={chunk} query={query} />)}
    </ul>
  );
}

const regions = groupDirectory(globalDirectoryClusterNames, globalDirectorySummaries, (r) => r[3]);
const industries = groupByCategory(globalDirectorySummaries, (r) => globalDirectoryCategoryNames[r[2]] ?? "");

let searchIndex: ReturnType<typeof createDirectorySearch<Row>> | undefined;
function searchDirectory(q: string): Map<Row, number> {
  searchIndex ??= createDirectorySearch<Row>(
    globalDirectorySummaries,
    globalDirectoryCategoryNames,
    globalDirectoryClusterNames,
    { name: (r) => r[1], category: (r) => r[2], cluster: (r) => r[3] },
  );
  return searchIndex(q);
}

/**
 * The count line and the grouped list.
 *
 * A broad search matches most of the directory, so it renders the best
 * {@link SEARCH_PREVIEW} matches inside their groups; every other group keeps
 * its heading, its match count and a control that lists the rest.
 */
const DirectoryResults = memo(function DirectoryResults({
  q,
  axis,
  region,
  onClear,
}: {
  q: string;
  axis: Axis;
  region: string;
  onClear: () => void;
}) {
  const [browseOpen, setBrowseOpen] = useState<Record<string, boolean>>({});
  // What the reader opened or closed during this search; a new query starts over.
  const [searchOpen, setSearchOpen] = useState<{ q: string; open: Record<string, boolean> }>({ q: "", open: {} });
  const searchChoices = searchOpen.q === q ? searchOpen.open : {};

  const scores = useMemo(() => (q ? searchDirectory(q) : null), [q]);

  const regionView = useMemo(
    () =>
      regions
        .filter((r) => axis === "region" && (!region || r.name === region))
        .map((r) => {
          const blocks = r.clusters
            .map((c) => ({
              key: String(c.index),
              label: c.label,
              items: scores ? c.items.filter((row) => scores.has(row)) : c.items,
            }))
            .filter((b) => b.items.length > 0);
          return { name: r.name, count: blocks.reduce((n, b) => n + b.items.length, 0), blocks };
        })
        .filter((r) => r.count > 0),
    [axis, region, scores],
  );

  const industryView = useMemo(
    () =>
      axis === "industry"
        ? industries
            .map((g) => ({ name: g.name, items: scores ? g.items.filter((row) => scores.has(row)) : g.items }))
            .filter((g) => g.items.length > 0)
        : [],
    [axis, scores],
  );

  const visibleRows = useMemo<Row[]>(
    () =>
      axis === "region"
        ? regionView.flatMap((r) => r.blocks.flatMap((b) => b.items))
        : industryView.flatMap((g) => g.items),
    [axis, regionView, industryView],
  );
  const total = visibleRows.length;

  // "Show all" raises the limit in steps, so thousands of rows never land in one frame.
  const [showAll, setShowAll] = useState({ q: "", limit: SEARCH_PREVIEW });
  const limit = showAll.q === q ? showAll.limit : SEARCH_PREVIEW;
  useEffect(() => {
    if (limit <= SEARCH_PREVIEW || limit >= total) return;
    const id = window.setTimeout(
      () => startTransition(() => setShowAll({ q, limit: limit + SHOW_ALL_STEP })),
      0,
    );
    return () => window.clearTimeout(id);
  }, [q, limit, total]);

  const best = useMemo(
    () => (scores ? pickBest(visibleRows, scores, limit) : null),
    [scores, visibleRows, limit],
  );

  const isOpen = (key: string, openForSearch: boolean) =>
    q ? (searchChoices[key] ?? openForSearch) : !!browseOpen[key];
  const setOpen = (key: string, open: boolean) =>
    q
      ? setSearchOpen({ q, open: { ...searchChoices, [key]: open } })
      : setBrowseOpen((prev) => ({ ...prev, [key]: open }));

  return (
    <>
      {/* Meta */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[var(--muted-text)]" aria-live="polite">
        <span>
          {total === globalDirectorySummaries.length ? (
            <>
              <Highlight color="green">{globalDirectorySummaries.length.toLocaleString()} companies</Highlight>{" "}
              · {axis === "region" ? `${regions.length} regions` : `${industries.length} industries`}
            </>
          ) : (
            <>
              <Highlight color="green">{total.toLocaleString()}</Highlight> of {globalDirectorySummaries.length.toLocaleString()} companies
              {q && <> matching &ldquo;{q}&rdquo;</>}
              {best && total > SEARCH_PREVIEW && limit === SEARCH_PREVIEW && <> · best {best.size} shown</>}
            </>
          )}
        </span>
        {/* One button that changes its label, so keyboard focus is not lost on a click. */}
        {total > SEARCH_PREVIEW && q && (
          <button
            onClick={() =>
              setShowAll({ q, limit: limit === SEARCH_PREVIEW ? limit + SHOW_ALL_STEP : SEARCH_PREVIEW })
            }
            className="rounded text-xs font-semibold text-[var(--accent)] hover:underline focus-visible:outline-none focus-visible:ring-[var(--ring)]"
          >
            {limit === SEARCH_PREVIEW
              ? `Show all ${total.toLocaleString()} matches`
              : `Show best ${SEARCH_PREVIEW}`}
          </button>
        )}
        {total > 0 && (
          <button
            onClick={() => exportCsv(visibleRows)}
            className="rounded text-xs font-semibold text-[var(--accent)] hover:underline focus-visible:outline-none focus-visible:ring-[var(--ring)]"
          >
            Export CSV
          </button>
        )}
      </div>

      {/* Region axis: region → country */}
      {axis === "region" && (
        <div className="mt-5">
          {regionView.map((group) => {
            const key = `r:${group.name}`;
            const hasBest = !!best && group.blocks.some((b) => b.items.some((row) => best.has(row)));
            const open = isOpen(key, hasBest);
            // A group opened by hand gets a preview of its own best matches.
            const shownInGroup =
              open && scores && !hasBest
                ? pickBest(group.blocks.flatMap((b) => b.items), scores, SEARCH_PREVIEW)
                : best;
            return (
              <section key={group.name} className="border-b border-[var(--border-color)]">
                <Disclosure
                  open={open}
                  onToggle={() => setOpen(key, !open)}
                  summaryClassName="flex w-full items-baseline gap-3 py-3.5 text-left transition-colors hover:bg-[var(--subtle-bg)]/40 focus-visible:outline-none focus-visible:ring-[var(--ring)] rounded-sm"
                  summary={(expanded) => (
                    <>
                      <span aria-hidden="true" className={`inline-block text-[var(--muted-text)] transition-transform ${expanded ? "rotate-90" : ""}`}>▸</span>
                      <span className="text-base font-semibold tracking-tight text-[var(--foreground)]">
                        <HighlightedText text={group.name} query={q} color="green" />
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-[var(--muted-text)]">
                        <Highlight color="yellow">{group.count.toLocaleString()}</Highlight> {group.blocks.length} {group.blocks.length === 1 ? "country" : "countries"}
                      </span>
                    </>
                  )}
                >
                  <div className="pb-5 pl-6">
                    <MarkerRule className="mb-4" />
                    {group.blocks.map((block) => {
                      const clusterKey = `c:${block.key}`;
                      const shown = shownInGroup ? block.items.filter((row) => shownInGroup.has(row)) : [];
                      const complete = shown.length === block.items.length;
                      const clusterOpen = isOpen(clusterKey, complete);
                      const collapsible = q ? !complete : block.items.length > PREVIEW;
                      return (
                        <Disclosure
                          key={block.key}
                          open={clusterOpen}
                          onToggle={() => { if (!q || collapsible) setOpen(clusterKey, !clusterOpen); }}
                          className="mt-5 first:mt-0"
                          summaryClassName={`flex w-full items-baseline gap-3 rounded-sm text-left ${collapsible ? "cursor-pointer hover:opacity-90" : "cursor-default"} focus-visible:outline-none focus-visible:ring-[var(--ring)]`}
                            summary={(expanded) => (
                              <>
                                {flagEmoji(block.label) && (
                                  <span aria-hidden="true" className="shrink-0 text-base leading-none">
                                    {flagEmoji(block.label)}
                                  </span>
                                )}
                                <h3 className="text-sm font-semibold text-[var(--foreground)]"><HighlightedText text={block.label} query={q} /></h3>
                                <span className="text-xs text-[var(--muted-text)]">{block.items.length}</span>
                                {collapsible && <span className="ml-auto text-xs font-semibold text-[var(--accent)]">{expanded ? "Show less" : `See all ${block.items.length} →`}</span>}
                              </>
                            )}
                          preview={shown.length > 0 && (
                            <ul className={`${ROW_GRID} mt-3`}><CompanyRows rows={shown} query={q} /></ul>
                          )}
                        >
                          <AllCompanyRows key={q} rows={block.items} query={q} className="mt-3" />
                        </Disclosure>
                      );
                    })}
                  </div>
                </Disclosure>
              </section>
            );
          })}
        </div>
      )}

      {/* Industry axis: industry → companies */}
      {axis === "industry" && (
        <div className="mt-5">
          {industryView.map((group) => {
            const key = `i:${group.name}`;
            const shown = best ? group.items.filter((row) => best.has(row)) : [];
            const complete = shown.length === group.items.length;
            const open = isOpen(key, complete);
            const collapsible = q ? !complete : group.items.length > PREVIEW;
            return (
              <section key={group.name} className="border-b border-[var(--border-color)]">
                <Disclosure
                  open={open}
                  onToggle={() => { if (!q || collapsible) setOpen(key, !open); }}
                  summaryClassName={`flex w-full items-baseline gap-3 py-3.5 text-left rounded-sm ${collapsible ? "cursor-pointer hover:bg-[var(--subtle-bg)]/40" : "cursor-default"} focus-visible:outline-none focus-visible:ring-[var(--ring)]`}
                  summary={(expanded) => (
                    <>
                      <span aria-hidden="true" className={`inline-block text-[var(--muted-text)] transition-transform ${expanded ? "rotate-90" : ""}`}>▸</span>
                      <span className="text-base font-semibold tracking-tight text-[var(--foreground)]"><HighlightedText text={group.name} query={q} color="green" /></span>
                      <span className="ml-auto shrink-0 text-xs text-[var(--muted-text)]">
                        <Highlight color="yellow">{group.items.length.toLocaleString()}</Highlight>
                      </span>
                      {collapsible && <span className="shrink-0 text-xs font-semibold text-[var(--accent)]">{expanded ? "Show less" : "See all →"}</span>}
                    </>
                  )}
                  preview={shown.length > 0 && (
                    <div className="pb-5 pl-6">
                      <ul className={ROW_GRID}><CompanyRows rows={shown} query={q} /></ul>
                    </div>
                  )}
                >
                  <div className="pb-5 pl-6">
                    <AllCompanyRows key={q} rows={group.items} query={q} />
                  </div>
                </Disclosure>
              </section>
            );
          })}
        </div>
      )}

      {total === 0 && (
        <div className="mt-6">
          <EmptyState
            title="No companies matched your search."
            description="Try a different name, category, or country."
            action={
              <button
                onClick={onClear}
                className="rounded-sm border border-[var(--border-color)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--border-strong)]"
              >
                Clear all filters
              </button>
            }
          />
        </div>
      )}
    </>
  );
});

export function GlobalDirectoryClient() {
  const [query, setQuery] = useState("");
  const [axis, setAxis] = useState<Axis>("region");
  const [region, setRegion] = useState("");
  // The input repaints on its own; results follow and yield to the next keystroke.
  const deferredQuery = useDeferredValue(query);

  // State, not a ref: a query typed before the URL is read must still be written to it.
  const [restored, setRestored] = useState(false);
  const firstWriteRef = useRef(true);
  useEffect(() => {
    const id = window.setTimeout(() => {
      const filters = readGlobalFiltersFromParams(new URLSearchParams(window.location.search));
      if (filters) {
        setQuery(filters.query);
        setRegion(filters.region);
        setAxis(filters.axis);
      }
      setRestored(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!restored) return;
    const untouched = firstWriteRef.current && !query && !region && axis === "region";
    firstWriteRef.current = false;
    if (untouched) return;
    writeUrlFilters({
      q: query,
      by: axis === "industry" ? "industry" : null,
      region: axis === "region" && region ? region : null,
    });
  }, [restored, query, axis, region]);

  return (
    <div data-placement="global-directory" className="mt-8">
      {/* Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <svg className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-text)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z" />
          </svg>
          <input
            type="search"
            placeholder="Search companies by name, category, or country…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search the global fintech directory"
            className="w-full rounded-sm border border-[var(--border-color)] bg-[var(--subtle-bg)]/50 py-2.5 pl-10 pr-4 text-sm outline-none transition-colors focus:border-[var(--accent)]"
          />
          {query && (
            <button onClick={() => setQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded text-xs text-[var(--muted-text)] hover:text-[var(--foreground)]">
              Clear
            </button>
          )}
        </div>

        {/* Axis switch */}
        <div role="group" aria-label="Group companies by" className="flex shrink-0 rounded-sm border border-[var(--border-color)] p-0.5 text-xs font-medium">
          {(["region", "industry"] as Axis[]).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={axis === a}
              onClick={() => setAxis(a)}
              className={`rounded-[3px] px-3 py-1.5 transition-colors ${
                axis === a ? "bg-[var(--accent)] text-[var(--background)]" : "text-[var(--muted-text)] hover:text-[var(--foreground)]"
              }`}
            >
              By {a}
            </button>
          ))}
        </div>

        {axis === "region" && (
          <select
            aria-label="Filter by region"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            className="rounded-sm border border-[var(--border-color)] bg-[var(--subtle-bg)]/50 px-3 py-2 text-sm font-medium outline-none transition-colors hover:border-[var(--border-strong)] sm:max-w-52"
          >
            <option value="">All regions</option>
            {regions.map((r) => (
              <option key={r.name} value={r.name}>{r.name}</option>
            ))}
          </select>
        )}
      </div>

      <DirectoryResults
        q={deferredQuery.trim()}
        axis={axis}
        region={region}
        onClear={() => { setQuery(""); setRegion(""); }}
      />
    </div>
  );
}
