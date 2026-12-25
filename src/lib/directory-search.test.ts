import { describe, expect, it } from "vitest";
import {
  globalDirectoryCategoryNames as categories,
  globalDirectoryClusterNames as clusters,
  globalDirectorySummaries as rows,
} from "@/generated/global-directory-summaries";
import { createDirectorySearch, pickBest } from "./directory-search";
import { fuzzyMatchAny } from "./fuzzy";

const search = createDirectorySearch(rows, categories, clusters, {
  name: (r) => r[1],
  category: (r) => r[2],
  cluster: (r) => r[3],
});

describe("createDirectorySearch", () => {
  // Every letter and digit, real words, typos, case, spacing, punctuation,
  // non-Latin text and characters whose lowercase form changes length.
  const queries = [
    ..."abcdefghijklmnopqrstuvwxyz0123456789-&.",
    "payments", "PAYMENTS", "  stripe ", "strpe", "united states", "united  states", "bank uk",
    "neobank", "—", "é", "İ", "ß", "銀行", "zzzzqq", "(", "\\", "a b",
    ...rows.filter((_, i) => i % 150 === 0).map((r) => r[1]),
    ...categories.filter((_, i) => i % 20 === 0),
  ];

  it.each(queries)("matches the same rows as fuzzyMatchAny for %j", (q) => {
    const expected = rows.filter((r) =>
      fuzzyMatchAny([r[1], categories[r[2]] ?? "", clusters[r[3]] ?? ""], q),
    );
    expect([...search(q).keys()]).toEqual(expected);
  });

  it("tolerates rows with an unknown category or cluster", () => {
    const odd = createDirectorySearch([["Acme", 9, 9]] as const, ["Bank"], ["EU"], {
      name: (r) => r[0],
      category: (r) => r[1],
      cluster: (r) => r[2],
    });
    expect(odd("acme").size).toBe(1);
    expect(odd("bank").size).toBe(0);
  });
});

describe("pickBest", () => {
  it("puts a literal name match ahead of category and loose matches", () => {
    const small = [["Fiserv", 0], ["Planet Payments", 1], ["Pay Me Now Ltd", 1]] as const;
    const scores = createDirectorySearch(small, ["Payments", "Bank"], [], {
      name: (r) => r[0],
      category: (r) => r[1],
      cluster: () => -1,
    })("payments");
    expect([...pickBest(small, scores, 1)]).toEqual([small[1]]);
  });

  it("returns everything within the limit, and keeps source order on ties", () => {
    const scores = new Map([["a", 5], ["b", 5], ["c", 9]]);
    expect([...pickBest(["a", "b", "c"], scores, 3)]).toEqual(["a", "b", "c"]);
    expect([...pickBest(["a", "b", "c"], scores, 2)]).toEqual(["c", "a"]);
    expect([...pickBest(["x", "a"], scores, 1)]).toEqual(["a"]);
  });
});
