import {useEffect, useRef, useState} from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Film,
  Play,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import type {ImdbEntry, MediaTitle, RottenTomatoesScore} from '../types';
import {MediaArtwork} from './MediaArtwork';

type MobileFilter = 'all' | 'movies' | 'series' | 'netflix' | 'disney' | 'hulu' | 'prime' | 'library';

interface ImdbDetailData {
  imdbId: string;
  description: string | null;
  imdbRating: number | null;
  runtime: string | null;
  genres: string[];
  releaseInfo: string | null;
}

interface MobileEpisodeItem {
  season: number;
  episode: number;
  title: string;
  description: string;
  thumbnail: string | null;
}

interface MobileSeasonGroup {
  season: number;
  episodes: MobileEpisodeItem[];
}

interface MobileHomeProps {
  browseFilter: MobileFilter;
  onChangeFilter: (filter: MobileFilter) => void;
  netflix: ImdbEntry[];
  disney: ImdbEntry[];
  hulu: ImdbEntry[];
  prime: ImdbEntry[];
  pickedForYou: ImdbEntry[];
  becauseYouLiked: {anchorTitle: string; items: ImdbEntry[]} | null;
  likedRowItems: ImdbEntry[];
  continueWatching: MediaTitle[];
  catalog: MediaTitle[];
  likedIds: Set<string>;
  dislikedIds: Set<string>;
  savedIds: Set<string>;
  rtScores: Record<string, RottenTomatoesScore>;
  loading: boolean;
  onPlayStreaming: (entry: ImdbEntry) => void;
  onOpenCatalogItem: (item: MediaTitle) => void;
  onLike: (entry: ImdbEntry) => void;
  onDislike: (entry: ImdbEntry) => void;
  onSave: (entry: ImdbEntry) => void;
}

const FILTER_TABS: Array<{id: MobileFilter; label: string}> = [
  {id: 'all', label: 'All'},
  {id: 'movies', label: 'Movies'},
  {id: 'series', label: 'TV Shows'},
  {id: 'netflix', label: 'Netflix'},
  {id: 'disney', label: 'Disney+'},
  {id: 'hulu', label: 'Hulu'},
  {id: 'prime', label: 'Prime'},
  {id: 'library', label: 'FTP'},
];

const FALLBACK_GRADIENTS: Array<[string, string]> = [
  ['#2A1810', '#7C2D12'],
  ['#1E1B24', '#581C87'],
  ['#0F172A', '#1E3A5F'],
  ['#14211D', '#115E59'],
];

function getFallbackBg(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  const [from, to] = FALLBACK_GRADIENTS[Math.abs(hash) % FALLBACK_GRADIENTS.length];
  return `linear-gradient(145deg, ${from} 0%, ${to} 70%, #0C0A09 100%)`;
}

function MobilePosterArt({item, eager = false}: {item: ImdbEntry; eager?: boolean}) {
  const [failed, setFailed] = useState(false);
  const src = item.posterUrl || item.backdropUrl;

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={item.title}
        referrerPolicy="no-referrer"
        loading={eager ? 'eager' : 'lazy'}
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    );
  }

  return (
    <div
      style={{background: getFallbackBg(item.imdbId)}}
      className="flex h-full w-full flex-col items-center justify-center p-4 text-center"
    >
      <Film className="mb-2 h-6 w-6 text-white/45" aria-hidden="true" />
      <p className="font-display line-clamp-3 text-sm font-semibold text-white">{item.title}</p>
    </div>
  );
}

function MobileShelfRow({
  heading,
  items,
  onSelect,
  onSeeAll,
}: {
  heading: string;
  items: ImdbEntry[];
  onSelect: (item: ImdbEntry) => void;
  onSeeAll?: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between px-4">
        <h2 className="font-display text-[17px] font-semibold tracking-tight text-white">
          {heading}
        </h2>
        {onSeeAll && (
          <button
            type="button"
            onClick={onSeeAll}
            className="text-xs font-medium text-zinc-400 transition-colors hover:text-[#FB923C] cursor-pointer"
          >
            See All
          </button>
        )}
      </div>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1 snap-x snap-mandatory">
        {items.map((item) => (
          <button
            key={`${heading}-${item.imdbId}`}
            type="button"
            onClick={() => onSelect(item)}
            className="relative w-[118px] shrink-0 snap-start overflow-hidden rounded-2xl bg-[#181310] text-left ring-1 ring-white/10 active:scale-[0.97] transition-transform cursor-pointer"
          >
            <div className="aspect-[2/3] w-full overflow-hidden">
              <MobilePosterArt item={item} />
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/45 to-transparent p-2.5 pt-8">
              <p className="font-display line-clamp-2 text-[12px] font-semibold leading-tight text-white">
                {item.title}
              </p>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

export function MobileHome({
  browseFilter,
  onChangeFilter,
  netflix,
  disney,
  hulu,
  prime,
  pickedForYou,
  becauseYouLiked,
  likedRowItems,
  continueWatching,
  catalog,
  likedIds,
  dislikedIds,
  savedIds,
  rtScores,
  loading,
  onPlayStreaming,
  onOpenCatalogItem,
  onLike,
  onDislike,
  onSave,
}: MobileHomeProps) {
  const [spotlightIndex, setSpotlightIndex] = useState(0);
  const [detailEntry, setDetailEntry] = useState<ImdbEntry | null>(null);
  const [imdbDetails, setImdbDetails] = useState<Record<string, ImdbDetailData>>({});
  const [detailSeasons, setDetailSeasons] = useState<MobileSeasonGroup[]>([]);
  const [detailSeasonNum, setDetailSeasonNum] = useState(1);
  const [loadingDetailEps, setLoadingDetailEps] = useState(false);
  const fetchedIdsRef = useRef<Set<string>>(new Set());
  const touchStartX = useRef<number | null>(null);
  const [isTouching, setIsTouching] = useState(false);

  const filterPool = (list: ImdbEntry[]) =>
    list.filter((entry) => {
      if (dislikedIds.has(entry.imdbId)) return false;
      if (browseFilter === 'movies') return entry.kind === 'Movie';
      if (browseFilter === 'series') return entry.kind === 'Series';
      return true;
    });

  const spotlightPool: ImdbEntry[] = (() => {
    let raw: ImdbEntry[] = [];
    if (browseFilter === 'netflix') raw = netflix;
    else if (browseFilter === 'disney') raw = disney;
    else if (browseFilter === 'hulu') raw = hulu;
    else if (browseFilter === 'prime') raw = prime;
    else {
      for (let i = 0; i < 4; i++) {
        if (netflix[i]) raw.push(netflix[i]);
        if (disney[i]) raw.push(disney[i]);
        if (hulu[i]) raw.push(hulu[i]);
        if (prime[i]) raw.push(prime[i]);
      }
    }
    const seen = new Set<string>();
    return filterPool(raw)
      .filter((item) => {
        if (seen.has(item.imdbId)) return false;
        seen.add(item.imdbId);
        return Boolean(item.posterUrl || item.backdropUrl);
      })
      .slice(0, 7);
  })();

  useEffect(() => {
    setSpotlightIndex(0);
  }, [browseFilter]);

  useEffect(() => {
    const target = detailEntry;
    if (!target?.imdbId || !/^tt\d{5,12}$/.test(target.imdbId)) return;
    if (fetchedIdsRef.current.has(target.imdbId)) return;
    fetchedIdsRef.current.add(target.imdbId);
    const kind = target.kind === 'Series' ? 'series' : 'movie';
    fetch(`/api/imdb/description?id=${encodeURIComponent(target.imdbId)}&kind=${kind}`)
      .then((res) => (res.ok ? (res.json() as Promise<ImdbDetailData>) : null))
      .then((data) => {
        if (data?.imdbId) {
          setImdbDetails((prev) => ({...prev, [data.imdbId]: data}));
        }
      })
      .catch(() => {
        // Fallback to synopsis silently
      });
  }, [detailEntry]);

  useEffect(() => {
    if (!detailEntry || detailEntry.kind !== 'Series') {
      setDetailSeasons([]);
      return;
    }
    let cancelled = false;
    setLoadingDetailEps(true);
    fetch(
      `/api/series/episodes?imdbId=${encodeURIComponent(detailEntry.imdbId)}&title=${encodeURIComponent(
        detailEntry.title,
      )}`,
    )
      .then((res) => (res.ok ? (res.json() as Promise<{seasons?: MobileSeasonGroup[]}>) : null))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.seasons) ? data.seasons : [];
        setDetailSeasons(list);
        if (list.length > 0) setDetailSeasonNum(list[0].season);
      })
      .catch(() => {
        if (!cancelled) setDetailSeasons([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetailEps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailEntry]);

  const len = spotlightPool.length;
  const activeIdx = len > 0 ? spotlightIndex % len : 0;
  const activeItem = len > 0 ? spotlightPool[activeIdx] : null;
  const prevItem = len > 1 ? spotlightPool[(activeIdx - 1 + len) % len] : null;
  const nextItem = len > 1 ? spotlightPool[(activeIdx + 1) % len] : null;

  const stepSpotlight = (delta: number) => {
    if (len <= 1) return;
    setSpotlightIndex((curr) => (curr + delta + len) % len);
  };

  useEffect(() => {
    if (len <= 1 || isTouching || detailEntry) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setSpotlightIndex((curr) => (curr + 1) % len);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [len, isTouching, detailEntry]);

  const activeRt = activeItem ? rtScores[activeItem.imdbId] ?? activeItem.rtScore ?? null : null;
  const detailMeta = detailEntry ? imdbDetails[detailEntry.imdbId] : null;
  const detailRt = detailEntry ? rtScores[detailEntry.imdbId] ?? detailEntry.rtScore ?? null : null;

  const metaLineParts = activeItem
    ? [
        activeItem.year ? String(activeItem.year) : null,
        activeItem.genres.slice(0, 2).join(' / ') || activeItem.kind,
        typeof activeItem.imdbRating === 'number'
          ? `IMDb ${activeItem.imdbRating.toFixed(1)}`
          : null,
        typeof activeRt?.score === 'number' ? `RT ${activeRt.score}%` : null,
      ].filter(Boolean)
    : [];

  return (
    <div
      className="min-h-[calc(100vh-120px)] pb-28 md:hidden"
      style={{
        background:
          'radial-gradient(90% 42% at 50% 18%, rgba(249,115,22,0.18) 0%, rgba(20,14,11,0.92) 48%, #090807 100%)',
      }}
    >
      {/* Category pill filter row matching reference mobile UI */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 pt-1 pb-4">
        {FILTER_TABS.map((tab) => {
          const active = browseFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeFilter(tab.id)}
              className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-full px-4 py-1 text-[13px] font-medium transition-all cursor-pointer ${
                active
                  ? 'bg-[#2E251F] text-white ring-1 ring-white/25'
                  : 'bg-white/[0.06] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {browseFilter === 'library' ? (
        <div className="space-y-6 px-4 pt-2">
          <h2 className="font-display text-lg font-semibold text-white">My FTP Library</h2>
          <div className="grid grid-cols-3 gap-3">
            {catalog.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenCatalogItem(item)}
                className="relative overflow-hidden rounded-2xl bg-[#181310] text-left ring-1 ring-white/10 active:scale-[0.97] transition-transform cursor-pointer"
              >
                <div className="aspect-[2/3] w-full overflow-hidden">
                  <MediaArtwork title={item} />
                </div>
                {typeof item.progressPercent === 'number' && item.progressPercent > 0 && (
                  <div className="absolute right-0 bottom-0 left-0 h-[3px] bg-white/25">
                    <div
                      className="h-full bg-[#F97316]"
                      style={{width: `${Math.min(100, item.progressPercent)}%`}}
                    />
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/40 to-transparent p-2 pt-6">
                  <p className="font-display line-clamp-2 text-[11px] font-semibold leading-tight text-white">
                    {item.title}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-7">
          {/* Signature 3-poster centered spotlight carousel */}
          {activeItem ? (
            <section
              className="space-y-4 overflow-hidden"
              onTouchStart={(e) => {
                setIsTouching(true);
                touchStartX.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                setIsTouching(false);
                if (touchStartX.current === null) return;
                const delta = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
                touchStartX.current = null;
                if (Math.abs(delta) > 38) {
                  stepSpotlight(delta < 0 ? 1 : -1);
                }
              }}
              onTouchCancel={() => setIsTouching(false)}
            >
              <div className="relative flex items-center justify-center gap-3 px-0 pt-1">
                {/* Left peeking card */}
                {prevItem && (
                  <button
                    type="button"
                    onClick={() => stepSpotlight(-1)}
                    aria-label={`Focus ${prevItem.title}`}
                    className="-ml-12 h-[228px] w-[132px] shrink-0 overflow-hidden rounded-[18px] bg-[#16120F] opacity-75 ring-1 ring-white/10 transition-all duration-300 cursor-pointer"
                  >
                    <MobilePosterArt item={prevItem} />
                  </button>
                )}

                {/* Center spotlight card with warm orange rim */}
                <button
                  key={activeItem.imdbId}
                  type="button"
                  onClick={() =>
                    activeItem.kind === 'Series'
                      ? setDetailEntry(activeItem)
                      : onPlayStreaming(activeItem)
                  }
                  aria-label={
                    activeItem.kind === 'Series'
                      ? `Open seasons and episodes for ${activeItem.title}`
                      : `Play ${activeItem.title}`
                  }
                  className="relative h-[278px] w-[200px] shrink-0 overflow-hidden rounded-[22px] bg-[#16120F] ring-1 ring-[#FB923C]/70 shadow-[0_20px_50px_rgba(249,115,22,0.28)] active:scale-[0.98] transition-all duration-300 cursor-pointer"
                >
                  <MobilePosterArt item={activeItem} eager />
                </button>

                {/* Right peeking card */}
                {nextItem && (
                  <button
                    type="button"
                    onClick={() => stepSpotlight(1)}
                    aria-label={`Focus ${nextItem.title}`}
                    className="-mr-12 h-[228px] w-[132px] shrink-0 overflow-hidden rounded-[18px] bg-[#16120F] opacity-75 ring-1 ring-white/10 transition-all duration-300 cursor-pointer"
                  >
                    <MobilePosterArt item={nextItem} />
                  </button>
                )}

                {len > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => stepSpotlight(-1)}
                      aria-label="Previous spotlight title"
                      className="absolute top-1/2 left-2.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/15 backdrop-blur-sm active:scale-95 transition-transform cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepSpotlight(1)}
                      aria-label="Next spotlight title"
                      className="absolute top-1/2 right-2.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/15 backdrop-blur-sm active:scale-95 transition-transform cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>

              {/* Centered title, metadata, and twin orange/dark CTAs */}
              <div className="space-y-3 px-6 text-center">
                <div>
                  <h1 className="font-display line-clamp-2 text-2xl font-bold tracking-tight text-white">
                    {activeItem.title}
                  </h1>
                  <p className="mt-1 text-xs font-medium text-zinc-300 tabular-nums">
                    {metaLineParts.join('  ·  ')}
                  </p>
                </div>

                <div className="mx-auto flex max-w-[300px] items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onPlayStreaming(activeItem)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#FB923C] to-[#EA580C] px-5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(249,115,22,0.35)] active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>Watch Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailEntry(activeItem)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] px-5 text-sm font-medium text-white backdrop-blur-sm active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    Details
                  </button>
                </div>

                {/* Orange pill dot pagination */}
                {len > 1 && (
                  <div className="flex items-center justify-center gap-1.5 pt-1">
                    {spotlightPool.map((item, idx) => (
                      <button
                        key={`dot-${item.imdbId}`}
                        type="button"
                        onClick={() => setSpotlightIndex(idx)}
                        aria-label={`Spotlight ${item.title}`}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          idx === activeIdx ? 'w-5 bg-[#F97316]' : 'w-1.5 bg-white/25'
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : loading ? (
            <div className="flex flex-col items-center gap-4 px-6 pt-2">
              <div className="h-[278px] w-[200px] animate-pulse rounded-[22px] bg-white/10" />
              <div className="h-6 w-48 animate-pulse rounded bg-white/10" />
              <div className="flex w-full max-w-[290px] gap-2.5">
                <div className="h-11 flex-1 animate-pulse rounded-full bg-orange-500/30" />
                <div className="h-11 flex-1 animate-pulse rounded-full bg-white/10" />
              </div>
            </div>
          ) : null}

          {/* Continue Watching row (when user has watched progress) */}
          {continueWatching.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display px-4 text-[17px] font-semibold tracking-tight text-white">
                Continue Watching
              </h2>
              <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1 snap-x">
                {continueWatching.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenCatalogItem(item)}
                    className="relative w-[148px] shrink-0 snap-start overflow-hidden rounded-2xl bg-[#181310] text-left ring-1 ring-white/10 cursor-pointer"
                  >
                    <div className="aspect-[16/10] w-full overflow-hidden">
                      <MediaArtwork title={item} variant="backdrop" />
                    </div>
                    <div className="p-2">
                      <p className="truncate text-xs font-semibold text-white">{item.title}</p>
                      <p className="text-[10px] text-zinc-400 tabular-nums">
                        {Math.round(item.progressPercent ?? 0)}% watched
                      </p>
                    </div>
                    <div className="absolute right-0 bottom-0 left-0 h-[3px] bg-white/20">
                      <div
                        className="h-full bg-[#F97316]"
                        style={{width: `${Math.min(100, item.progressPercent ?? 0)}%`}}
                      />
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Horizontal Live Streaming Picks matching reference shelf style */}
          {browseFilter === 'all' && pickedForYou.length > 0 && (
            <MobileShelfRow
              heading="Picked For You"
              items={filterPool(pickedForYou)}
              onSelect={(entry) => setDetailEntry(entry)}
            />
          )}

          {browseFilter === 'all' && likedRowItems.length > 0 && (
            <MobileShelfRow
              heading="Liked by You"
              items={filterPool(likedRowItems)}
              onSelect={(entry) => setDetailEntry(entry)}
            />
          )}

          {(browseFilter === 'all' || browseFilter === 'movies' || browseFilter === 'series' || browseFilter === 'netflix') && (
            <MobileShelfRow
              heading="Netflix Picks"
              items={filterPool(netflix)}
              onSelect={(entry) => setDetailEntry(entry)}
              onSeeAll={browseFilter === 'all' ? () => onChangeFilter('netflix') : undefined}
            />
          )}

          {(browseFilter === 'all' || browseFilter === 'movies' || browseFilter === 'series' || browseFilter === 'disney') && (
            <MobileShelfRow
              heading="Disney+ Picks"
              items={filterPool(disney)}
              onSelect={(entry) => setDetailEntry(entry)}
              onSeeAll={browseFilter === 'all' ? () => onChangeFilter('disney') : undefined}
            />
          )}

          {(browseFilter === 'all' || browseFilter === 'movies' || browseFilter === 'series' || browseFilter === 'hulu') && (
            <MobileShelfRow
              heading="Hulu Picks"
              items={filterPool(hulu)}
              onSelect={(entry) => setDetailEntry(entry)}
              onSeeAll={browseFilter === 'all' ? () => onChangeFilter('hulu') : undefined}
            />
          )}

          {(browseFilter === 'all' || browseFilter === 'movies' || browseFilter === 'series' || browseFilter === 'prime') && (
            <MobileShelfRow
              heading="Prime Video Picks"
              items={filterPool(prime)}
              onSelect={(entry) => setDetailEntry(entry)}
              onSeeAll={browseFilter === 'all' ? () => onChangeFilter('prime') : undefined}
            />
          )}

          {browseFilter === 'all' && becauseYouLiked && becauseYouLiked.items.length > 0 && (
            <MobileShelfRow
              heading={`Because You Liked ${becauseYouLiked.anchorTitle}`}
              items={filterPool(becauseYouLiked.items)}
              onSelect={(entry) => setDetailEntry(entry)}
            />
          )}
        </div>
      )}

      {/* Sleek Bottom Sheet Details Modal with Live IMDb Description */}
      {detailEntry && (
        <div className="fixed inset-0 z-50 flex items-end md:hidden">
          <button
            type="button"
            aria-label="Close details"
            onClick={() => setDetailEntry(null)}
            className="absolute inset-0 bg-black/75 backdrop-blur-xs"
          />
          <div className="relative z-10 w-full max-h-[82vh] overflow-y-auto rounded-t-3xl border-t border-white/12 bg-[#14110F] p-5 pb-8 shadow-2xl">
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/25" />
            <div className="flex items-start justify-between gap-4">
              <div className="flex gap-3.5">
                <div className="h-[104px] w-[72px] shrink-0 overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
                  <MobilePosterArt item={detailEntry} eager />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-xl font-bold leading-tight text-white">
                    {detailEntry.title}
                  </h3>
                  <p className="mt-1 text-xs font-medium text-zinc-400 tabular-nums">
                    {[
                      detailEntry.year ?? detailMeta?.releaseInfo?.replace(/[–-].*$/, ''),
                      detailMeta?.runtime || detailEntry.runtime,
                      detailMeta?.genres?.[0] || detailEntry.genres?.[0] || detailEntry.kind,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="mt-1.5 flex items-center gap-2 text-xs font-semibold tabular-nums">
                    {(detailMeta?.imdbRating ?? detailEntry.imdbRating) !== null && (
                      <span className="text-[#F5C518]">
                        IMDb {(detailMeta?.imdbRating ?? detailEntry.imdbRating)!.toFixed(1)}
                      </span>
                    )}
                    {typeof detailRt?.score === 'number' && (
                      <span
                        className={detailRt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'}
                      >
                        RT {detailRt.score}%
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailEntry(null)}
                aria-label="Close"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/8 text-zinc-300 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-zinc-200">
              {detailMeta?.description || detailEntry.synopsis || 'Loading description from IMDb…'}
            </p>

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const chosen = detailEntry;
                  setDetailEntry(null);
                  onPlayStreaming(chosen);
                }}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#FB923C] to-[#EA580C] px-5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(249,115,22,0.35)] cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Play from FTP</span>
              </button>
              <button
                type="button"
                onClick={() => onLike(detailEntry)}
                aria-label="Like"
                aria-pressed={likedIds.has(detailEntry.imdbId)}
                className={`flex h-[46px] w-[46px] items-center justify-center rounded-full border cursor-pointer ${
                  likedIds.has(detailEntry.imdbId)
                    ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                    : 'border-white/15 bg-white/8 text-zinc-200'
                }`}
              >
                <ThumbsUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onDislike(detailEntry)}
                aria-label="Dislike"
                aria-pressed={dislikedIds.has(detailEntry.imdbId)}
                className={`flex h-[46px] w-[46px] items-center justify-center rounded-full border cursor-pointer ${
                  dislikedIds.has(detailEntry.imdbId)
                    ? 'border-rose-400/70 bg-rose-500/20 text-rose-300'
                    : 'border-white/15 bg-white/8 text-zinc-200'
                }`}
              >
                <ThumbsDown className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onSave(detailEntry)}
                aria-label="Save to library"
                aria-pressed={savedIds.has(detailEntry.imdbId)}
                className={`flex h-[46px] w-[46px] items-center justify-center rounded-full border cursor-pointer ${
                  savedIds.has(detailEntry.imdbId)
                    ? 'border-[#F97316] bg-[#F97316]/25 text-white'
                    : 'border-white/15 bg-white/8 text-zinc-200'
                }`}
              >
                <Bookmark className="h-4 w-4" />
              </button>
            </div>

            {detailEntry.kind === 'Series' && (
              <div className="mt-5 space-y-2.5 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">
                    Seasons &amp; Episodes
                  </h4>
                  {detailSeasons.length > 0 && (
                    <select
                      value={detailSeasonNum}
                      onChange={(e) => setDetailSeasonNum(Number(e.target.value))}
                      aria-label="Select season"
                      className="rounded-lg border border-white/15 bg-[#0C0A09] px-2.5 py-1 text-xs font-medium text-white cursor-pointer"
                    >
                      {detailSeasons.map((s) => (
                        <option key={s.season} value={s.season}>
                          Season {s.season} ({s.episodes.length})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {loadingDetailEps ? (
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 animate-pulse rounded-xl bg-white/5" />
                    ))}
                  </div>
                ) : (() => {
                  const group =
                    detailSeasons.find((s) => s.season === detailSeasonNum) ?? detailSeasons[0];
                  if (!group || group.episodes.length === 0) {
                    return (
                      <p className="text-xs text-zinc-500">
                        No IMDb episode list available yet for this series.
                      </p>
                    );
                  }
                  return (
                    <ul className="max-h-56 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/10 bg-[#0C0A09]">
                      {group.episodes.map((ep) => (
                        <li key={`${ep.season}-${ep.episode}`}>
                          <button
                            type="button"
                            onClick={() => {
                              const tag = `S${String(ep.season).padStart(2, '0')}E${String(
                                ep.episode,
                              ).padStart(2, '0')}`;
                              const chosen = detailEntry;
                              setDetailEntry(null);
                              onPlayStreaming({...chosen, title: `${chosen.title} ${tag}`});
                            }}
                            className="flex w-full items-center gap-3 p-2.5 text-left active:bg-white/10 cursor-pointer"
                          >
                            <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                              {ep.thumbnail ? (
                                <img
                                  src={ep.thumbnail}
                                  alt={`S${ep.season}E${ep.episode}`}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[10px] text-zinc-500">
                                  E{ep.episode}
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-white">
                                <span className="mr-1 text-[#FB923C] tabular-nums">
                                  {ep.episode}.
                                </span>
                                {ep.title}
                              </p>
                              {ep.description && (
                                <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-400">
                                  {ep.description}
                                </p>
                              )}
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
