/**
 * Search over a large directory (thousands of rows, each tagged with a
 * category and a cluster).
 *
 * Matching is the same as calling `fuzzyMatchAny([name, category, cluster], q)`
 * on every row, but names are lowercased once, and each category and cluster
 * name is scored once per query rather than once per row that carries it.
 *
 * Rendering every match is what makes a search slow, so {@link pickBest}
 * chooses the few rows worth showing before the reader asks for the rest.
 */
import { FUZZY_MIN_SCORE, fuzzyScoreFolded } from "./fuzzy";

/** Lifts a literal name match above any category, cluster or loose match. */
const NAME_MATCH_BONUS = 1000;
/** Loose (skipped-character) matches score 40 at most; literal ones score 60 or more. */
const LITERAL_MATCH_SCORE = 60;

export interface DirectoryFields<T> {
  name: (row: T) => string;
  category: (row: T) => number;
  cluster: (row: T) => number;
}

/** Returns a search function giving every matching row and how well it matched. */
export function createDirectorySearch<T>(
  rows: readonly T[],
  categoryNames: readonly string[],
  clusterNames: readonly string[],
  fields: DirectoryFields<T>,
): (query: string) => Map<T, number> {
  const names = rows.map((row) => fields.name(row).toLowerCase());
  const categories = categoryNames.map((name) => name.toLowerCase());
  const clusters = clusterNames.map((name) => name.toLowerCase());

  return (query) => {
    const needle = query.toLowerCase().trim();
    const score = (hay: string) => fuzzyScoreFolded(hay, needle);
    const categoryScores = categories.map(score);
    const clusterScores = clusters.map(score);

    const matches = new Map<T, number>();
    rows.forEach((row, i) => {
      const nameScore = score(names[i]);
      const best = Math.max(
        nameScore >= LITERAL_MATCH_SCORE ? nameScore + NAME_MATCH_BONUS : nameScore,
        categoryScores[fields.category(row)] ?? 0,
        clusterScores[fields.cluster(row)] ?? 0,
      );
      if (best >= FUZZY_MIN_SCORE) matches.set(row, best);
    });
    return matches;
  };
}

/** The `limit` best-scoring rows. Ties keep the order of `rows`. */
export function pickBest<T>(
  rows: readonly T[],
  scores: ReadonlyMap<T, number>,
  limit: number,
): Set<T> {
  if (rows.length <= limit) return new Set(rows);
  const scoreOf = (row: T) => scores.get(row) ?? 0;
  return new Set([...rows].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, limit));
}
