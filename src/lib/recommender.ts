import type {
  FtpSourceDefinition,
  InteractionType,
  MediaTitle,
  TasteInsight,
  WatchEvent,
} from '../types';

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'over',
  'under',
  'when',
  'who',
  'where',
  'while',
  'after',
  'before',
  'about',
  'only',
  'their',
  'them',
  'his',
  'her',
  'its',
  'two',
  'one',
]);

const HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000; // 30-day recency decay

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function getEraBucket(year: number): string {
  if (!year || year < 1990) return 'Classic';
  if (year < 2005) return '1990s–2000s';
  if (year < 2015) return '2005–2014';
  if (year < 2022) return '2015–2021';
  return 'Recent';
}

/**
 * Maps a movie or series into a sparse weighted feature vector
 * across genre, source/service, format, release era, and content keywords.
 */
export function buildFeatureVector(item: MediaTitle): Map<string, number> {
  const vec = new Map<string, number>();
  const add = (key: string, weight: number) => {
    vec.set(key, (vec.get(key) ?? 0) + weight);
  };

  if (item.genre) {
    add(`genre:${item.genre.toLowerCase()}`, 2.4);
  }
  add(`service:${item.serviceId}`, 1.1);
  add(`kind:${item.kind.toLowerCase()}`, 0.9);
  add(`era:${getEraBucket(item.year).toLowerCase()}`, 0.8);
  if (item.sourcePortal) {
    add(`source:${item.sourcePortal.toLowerCase()}`, 1.25);
  }

  const tokens = tokenize(`${item.title} ${item.synopsis}`);
  const counts = new Map<string, number>();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  for (const [token, count] of counts.entries()) {
    // Sublinear TF weighting
    add(`kw:${token}`, Math.min(1.1, 0.35 * (1 + Math.log(count))));
  }

  return vec;
}

function getEventWeight(event: WatchEvent): number {
  switch (event.type) {
    case 'like':
      return 3.5;
    case 'list':
      return 2.4;
    case 'watch':
      return 2.0;
    case 'progress': {
      const pct = Math.max(0, Math.min(100, event.value ?? 0));
      return 0.6 + (pct / 100) * 3.8;
    }
    case 'dislike':
      return -3.2;
    case 'inspect':
    default:
      return 0.35;
  }
}

function decayFactor(timestamp: number, now: number): number {
  const age = Math.max(0, now - timestamp);
  return Math.pow(0.5, age / HALF_LIFE_MS);
}

/**
 * Builds the learned user preference vector from timestamped watch & feedback history.
 */
export function buildUserTasteVector(
  catalog: MediaTitle[],
  events: WatchEvent[],
  now: number = Date.now(),
): Map<string, number> {
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const profile = new Map<string, number>();

  for (const event of events) {
    const item = byId.get(event.titleId);
    if (!item) continue;
    const strength = getEventWeight(event) * decayFactor(event.timestamp, now);
    if (Math.abs(strength) < 0.01) continue;

    const itemVec = buildFeatureVector(item);
    for (const [feature, weight] of itemVec.entries()) {
      profile.set(feature, (profile.get(feature) ?? 0) + weight * strength);
    }
  }

  return profile;
}

export function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const val of a.values()) normA += val * val;
  for (const val of b.values()) normB += val * val;
  if (normA === 0 || normB === 0) return 0;

  for (const [key, valA] of a.entries()) {
    const valB = b.get(key);
    if (valB !== undefined) {
      dot += valA * valB;
    }
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface RankedRecommendation {
  item: MediaTitle;
  similarity: number;
  matchScore: number | null; // null when cold start (no user history yet)
  reason: string;
}

export function rankCatalogForUser(
  catalog: MediaTitle[],
  events: WatchEvent[],
  likedIds: Set<string>,
  dislikedIds: Set<string>,
): RankedRecommendation[] {
  const hasLearningSignals = events.length > 0;
  const userVec = hasLearningSignals ? buildUserTasteVector(catalog, events) : new Map();

  // Track last explicitly watched item for simple reason strings
  const ranked = catalog.map((item) => {
    if (dislikedIds.has(item.id)) {
      return {
        item,
        similarity: -1,
        matchScore: hasLearningSignals ? 12 : null,
        reason: 'Marked not for you',
      };
    }

    if (!hasLearningSignals) {
      return {
        item,
        similarity: 0,
        matchScore: null,
        reason: 'Starter pick',
      };
    }

    const itemVec = buildFeatureVector(item);
    const sim = cosineSimilarity(userVec, itemVec);
    // Map cosine similarity [-1, 1] into readable affinity percentage [20, 99]
    const rawPct = Math.round(52 + sim * 46 + (likedIds.has(item.id) ? 8 : 0));
    const matchScore = Math.max(15, Math.min(99, rawPct));

    // Find strongest positive matching feature for explanation
    let bestFeature = '';
    let bestContribution = 0;
    for (const [key, val] of itemVec.entries()) {
      const userW = userVec.get(key) ?? 0;
      const contrib = userW * val;
      if (contrib > bestContribution && !key.startsWith('kw:')) {
        bestContribution = contrib;
        bestFeature = key;
      }
    }

    let reason = 'Matches your recent viewing';
    if (likedIds.has(item.id)) {
      reason = 'You liked this';
    } else if (bestFeature.startsWith('genre:')) {
      const genre = bestFeature.slice(6);
      reason = `Because you enjoy ${genre.charAt(0).toUpperCase() + genre.slice(1)}`;
    } else if (bestFeature.startsWith('source:')) {
      reason = `Popular on your ${bestFeature.slice(7)} history`;
    } else if (bestFeature.startsWith('era:')) {
      reason = `Matches your preferred era`;
    }

    return {
      item,
      similarity: sim + (likedIds.has(item.id) ? 0.12 : 0),
      matchScore,
      reason,
    };
  });

  return ranked.sort((a, b) => b.similarity - a.similarity);
}

/**
 * Finds the most similar titles to a given anchor title ("Because you watched ...").
 */
export function findSimilarTitles(
  anchor: MediaTitle,
  catalog: MediaTitle[],
  dislikedIds: Set<string>,
  limit = 6,
): MediaTitle[] {
  const anchorVec = buildFeatureVector(anchor);
  return catalog
    .filter((item) => item.id !== anchor.id && !dislikedIds.has(item.id))
    .map((item) => ({
      item,
      score: cosineSimilarity(anchorVec, buildFeatureVector(item)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/**
 * Computes human-readable learned taste weights for the Taste Profile tab.
 */
export function getTasteInsights(
  catalog: MediaTitle[],
  events: WatchEvent[],
  services: FtpSourceDefinition[],
): TasteInsight[] {
  if (events.length === 0) return [];
  const profile = buildUserTasteVector(catalog, events);
  const serviceMap = new Map(services.map((s) => [s.id, s.name]));

  const rows: Array<{
    key: string;
    label: string;
    category: 'Genre' | 'Source' | 'Format' | 'Era';
    weight: number;
  }> = [];

  for (const [key, weight] of profile.entries()) {
    if (weight <= 0.15) continue;
    if (key.startsWith('genre:')) {
      const name = key.slice(6);
      rows.push({
        key,
        label: name.charAt(0).toUpperCase() + name.slice(1),
        category: 'Genre',
        weight,
      });
    } else if (key.startsWith('source:')) {
      rows.push({key, label: key.slice(7), category: 'Source', weight});
    } else if (key.startsWith('service:')) {
      const id = key.slice(8);
      rows.push({key, label: serviceMap.get(id as FtpSourceDefinition['id']) ?? id, category: 'Source', weight});
    } else if (key.startsWith('kind:')) {
      const kind = key.slice(5);
      rows.push({
        key,
        label: kind === 'series' ? 'Series' : 'Movies',
        category: 'Format',
        weight,
      });
    } else if (key.startsWith('era:')) {
      const era = key.slice(4);
      rows.push({
        key,
        label: era.charAt(0).toUpperCase() + era.slice(1),
        category: 'Era',
        weight,
      });
    }
  }

  rows.sort((a, b) => b.weight - a.weight);
  const top = rows.slice(0, 10);
  const maxWeight = Math.max(...top.map((r) => r.weight), 1);

  return top.map((r) => ({
    ...r,
    normalized: Math.round((r.weight / maxWeight) * 100),
  }));
}

export function createWatchEvent(
  item: MediaTitle,
  type: InteractionType,
  value?: number,
): WatchEvent {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    titleId: item.id,
    titleName: item.title,
    type,
    value,
    timestamp: Date.now(),
  };
}
