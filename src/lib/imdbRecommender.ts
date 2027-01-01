import type {ImdbEntry} from '../types';

export interface ImdbPreferenceProfile {
  genreWeights: Map<string, number>;
  kindWeights: Map<string, number>;
  decadeWeights: Map<string, number>;
  signalCount: number;
  topGenres: string[];
  lastLikedTitle: ImdbEntry | null;
}

function getDecade(year: number | null): string {
  if (!year) return 'unknown';
  return `${Math.floor(year / 10) * 10}s`;
}

export function buildImdbPreferenceProfile(
  likedItems: ImdbEntry[],
  savedItems: ImdbEntry[],
  dislikedItems: ImdbEntry[],
  watchedItems: ImdbEntry[],
): ImdbPreferenceProfile {
  const genreWeights = new Map<string, number>();
  const kindWeights = new Map<string, number>();
  const decadeWeights = new Map<string, number>();

  const bump = (map: Map<string, number>, key: string, delta: number) => {
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  const applyItem = (item: ImdbEntry, weight: number) => {
    for (const g of item.genres) {
      const clean = g.trim().toLowerCase();
      if (clean && clean !== 'feature' && clean !== 'tv series') {
        bump(genreWeights, clean, weight);
      }
    }
    bump(kindWeights, item.kind.toLowerCase(), weight * 0.6);
    const decade = getDecade(item.year);
    if (decade !== 'unknown') bump(decadeWeights, decade, weight * 0.35);
  };

  for (const item of likedItems) applyItem(item, 2.6);
  for (const item of savedItems) applyItem(item, 1.8);
  for (const item of watchedItems) applyItem(item, 2.2);
  for (const item of dislikedItems) applyItem(item, -3.0);

  const topGenres = Array.from(genreWeights.entries())
    .filter(([, w]) => w > 0.25)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g.replace(/\b\w/g, (c) => c.toUpperCase()));

  return {
    genreWeights,
    kindWeights,
    decadeWeights,
    signalCount: likedItems.length + savedItems.length + dislikedItems.length + watchedItems.length,
    topGenres,
    lastLikedTitle: likedItems[0] ?? savedItems[0] ?? watchedItems[0] ?? null,
  };
}

export function scoreImdbItem(item: ImdbEntry, profile: ImdbPreferenceProfile): number {
  let score = 0;

  if (profile.signalCount > 0) {
    let genreScore = 0;
    for (const g of item.genres) {
      genreScore += profile.genreWeights.get(g.trim().toLowerCase()) ?? 0;
    }
    score += genreScore * 1.4;
    score += (profile.kindWeights.get(item.kind.toLowerCase()) ?? 0) * 0.9;
    score += (profile.decadeWeights.get(getDecade(item.year)) ?? 0) * 0.6;
  }

  // Quality prior from IMDb + Rotten Tomatoes
  if (typeof item.imdbRating === 'number') score += item.imdbRating * 0.45;
  if (typeof item.rtScore?.score === 'number') score += (item.rtScore.score / 100) * 2.4;

  return score;
}

export function rankImdbItemsForHome(
  pool: ImdbEntry[],
  dislikedIds: Set<string>,
  profile: ImdbPreferenceProfile,
): ImdbEntry[] {
  const seen = new Set<string>();
  const filtered: ImdbEntry[] = [];
  for (const item of pool) {
    if (seen.has(item.imdbId) || dislikedIds.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    filtered.push(item);
  }
  return filtered.sort((a, b) => scoreImdbItem(b, profile) - scoreImdbItem(a, profile));
}

export function findSimilarImdbTitles(
  anchor: ImdbEntry,
  pool: ImdbEntry[],
  dislikedIds: Set<string>,
  limit = 16,
): ImdbEntry[] {
  const anchorGenres = new Set(anchor.genres.map((g) => g.toLowerCase()));
  const seen = new Set<string>([anchor.imdbId]);
  const scored: Array<{item: ImdbEntry; sim: number}> = [];

  for (const item of pool) {
    if (seen.has(item.imdbId) || dislikedIds.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    let sim = 0;
    if (item.kind === anchor.kind) sim += 1.2;
    for (const g of item.genres) {
      if (anchorGenres.has(g.toLowerCase())) sim += 2.2;
    }
    if (anchor.year && item.year && Math.abs(anchor.year - item.year) <= 5) sim += 0.6;
    if (typeof item.imdbRating === 'number') sim += item.imdbRating * 0.15;
    if (sim > 1.2) scored.push({item, sim});
  }

  return scored
    .sort((a, b) => b.sim - a.sim)
    .slice(0, limit)
    .map((entry) => entry.item);
}
