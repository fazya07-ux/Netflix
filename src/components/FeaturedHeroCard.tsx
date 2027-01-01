import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ListVideo,
  Pause,
  Play,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {ImdbEntry, RottenTomatoesScore} from '../types';

interface ImdbDescriptionPayload {
  imdbId: string;
  description: string | null;
  imdbRating: number | null;
  runtime: string | null;
  genres: string[];
  releaseInfo: string | null;
  backdropUrl: string | null;
  posterUrl: string | null;
}

interface FeaturedHeroCardProps {
  items: ImdbEntry[];
  likedIds: Set<string>;
  dislikedIds: Set<string>;
  savedIds: Set<string>;
  rtScores: Record<string, RottenTomatoesScore>;
  onWatchNow: (entry: ImdbEntry) => void;
  onOpenSeries?: (entry: ImdbEntry) => void;
  onLike: (entry: ImdbEntry) => void;
  onDislike: (entry: ImdbEntry) => void;
  onSave: (entry: ImdbEntry) => void;
}

const SLIDE_INTERVAL_MS = 6500;

export function FeaturedHeroCard({
  items,
  likedIds,
  dislikedIds,
  savedIds,
  rtScores,
  onWatchNow,
  onOpenSeries,
  onLike,
  onDislike,
  onSave,
}: FeaturedHeroCardProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [imgFailed, setImgFailed] = useState<Record<string, boolean>>({});
  const [imdbDetails, setImdbDetails] = useState<Record<string, ImdbDescriptionPayload>>({});
  const fetchedRef = useRef<Set<string>>(new Set());
  const touchStartX = useRef<number | null>(null);

  const visibleItems = items.slice(0, 8);
  const count = visibleItems.length;
  const safeIndex = count > 0 ? index % count : 0;
  const active = visibleItems[safeIndex] ?? null;

  const prefetchDetail = useCallback((entry: ImdbEntry | undefined) => {
    if (!entry?.imdbId || !/^tt\d{5,12}$/.test(entry.imdbId)) return;
    if (fetchedRef.current.has(entry.imdbId)) return;
    fetchedRef.current.add(entry.imdbId);

    const kind = entry.kind === 'Series' ? 'series' : 'movie';
    fetch(`/api/imdb/description?id=${encodeURIComponent(entry.imdbId)}&kind=${kind}`)
      .then((res) => (res.ok ? (res.json() as Promise<ImdbDescriptionPayload>) : null))
      .then((data) => {
        if (data?.imdbId) {
          setImdbDetails((prev) => ({...prev, [data.imdbId]: data}));
        }
      })
      .catch(() => {
        // Fallback silently to existing synopsis
      });
  }, []);

  // Fetch authentic IMDb plot description for active slide and prefetch next slide
  useEffect(() => {
    if (!active) return;
    prefetchDetail(active);
    if (count > 1) {
      prefetchDetail(visibleItems[(safeIndex + 1) % count]);
    }
  }, [active, count, prefetchDetail, safeIndex, visibleItems]);

  // Reset index if item list shrinks significantly
  useEffect(() => {
    if (count > 0 && index >= count) {
      setIndex(0);
    }
  }, [count, index]);

  // Smooth auto-advance timer (pauses on hover, manual pause, or reduced motion)
  useEffect(() => {
    if (count <= 1 || paused || hovered) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [count, paused, hovered]);

  if (!active) return null;

  const detail = imdbDetails[active.imdbId];
  const description = detail?.description || active.synopsis || '';
  const rating = detail?.imdbRating ?? active.imdbRating;
  const rt = rtScores[active.imdbId] ?? active.rtScore ?? null;
  const primaryGenre = detail?.genres?.[0] || active.genres?.[0] || null;
  const yearLabel =
    active.year ?? (detail?.releaseInfo ? detail.releaseInfo.replace(/[–-].*$/, '') : null);
  const runtimeLabel = detail?.runtime || active.runtime || null;

  const metaParts: string[] = [active.kind === 'Series' ? 'Show' : 'Movie'];
  if (primaryGenre) metaParts.push(primaryGenre);
  if (yearLabel) metaParts.push(String(yearLabel));
  if (runtimeLabel) metaParts.push(runtimeLabel);

  const isLiked = likedIds.has(active.imdbId);
  const isDisliked = dislikedIds.has(active.imdbId);
  const isSaved = savedIds.has(active.imdbId);

  const prev = () => setIndex((i) => (i - 1 + count) % count);
  const next = () => setIndex((i) => (i + 1) % count);

  return (
    <section
      aria-label="Featured carousel"
      aria-roledescription="carousel"
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onKeyDown={(e) => {
        if (count <= 1) return;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          prev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          next();
        }
      }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null || count <= 1) return;
        const delta =
          (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) > 40) {
          if (delta < 0) next();
          else prev();
        }
      }}
      className="group relative h-[360px] w-full overflow-hidden rounded-[14px] bg-[#0B0B0E] ring-1 ring-white/10 focus-visible:outline-2 focus-visible:outline-white sm:h-[420px] lg:h-[460px]"
    >
      {/* Crossfading backdrop stack */}
      {visibleItems.map((slide, slideIdx) => {
        const slideDetail = imdbDetails[slide.imdbId];
        const src =
          (!imgFailed[slide.imdbId] && (slideDetail?.backdropUrl || slide.backdropUrl)) ||
          slide.posterUrl ||
          slideDetail?.posterUrl ||
          null;
        const isActive = slideIdx === safeIndex;

        return (
          <div
            key={slide.imdbId}
            aria-hidden={!isActive}
            className={`absolute inset-0 transition-opacity duration-700 ease-out ${
              isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            {src ? (
              <img
                src={src}
                alt={slide.title}
                referrerPolicy="no-referrer"
                loading={slideIdx === 0 || isActive ? 'eager' : 'lazy'}
                onError={() =>
                  setImgFailed((prevMap) => ({...prevMap, [slide.imdbId]: true}))
                }
                className={`h-full w-full object-cover object-[center_22%] transition-transform duration-[6500ms] ease-linear ${
                  isActive && !paused && !hovered ? 'scale-[1.04]' : 'scale-100'
                }`}
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  background:
                    'radial-gradient(circle at 75% 35%, rgba(229,9,20,0.22), rgba(10,10,14,0.95) 60%, #000000 100%)',
                }}
              />
            )}
          </div>
        );
      })}

      {/* Measured dark scrim on left & bottom for sharp typography contrast */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/92 via-black/62 to-transparent sm:via-black/48" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/92 via-black/18 to-transparent" />

      {/* Bottom-left editorial block with live IMDb description */}
      <div className="absolute inset-y-0 left-0 flex max-w-xl flex-col justify-end p-6 sm:p-9 lg:p-11">
        <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-[0.2em] text-white/85 uppercase">
          <span className="inline-block h-3.5 w-1.5 rounded-[1px] bg-[#E50914]" aria-hidden="true" />
          <span>{active.kind === 'Series' ? 'SERIES' : 'MOVIE'}</span>
          {count > 1 && (
            <span className="ml-1 text-[10px] font-medium tracking-normal text-zinc-400 tabular-nums">
              {safeIndex + 1} / {count}
            </span>
          )}
        </div>

        <h1 className="font-display line-clamp-2 text-3xl font-extrabold leading-[1.02] tracking-tight text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.85)] sm:text-5xl lg:text-[54px]">
          {active.title}
        </h1>

        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-zinc-200 sm:text-sm">
          <span>{metaParts.join(' · ')}</span>
          {typeof rating === 'number' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[#F5C518] tabular-nums">
                IMDb {rating.toFixed(1)}
              </span>
            </>
          )}
          {typeof rt?.score === 'number' && (
            <>
              <span aria-hidden="true">·</span>
              <span
                className={`font-semibold tabular-nums ${
                  rt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                RT {rt.score}%
              </span>
            </>
          )}
        </p>

        {description && (
          <p className="mt-3 line-clamp-3 max-w-lg text-[14px] leading-relaxed text-zinc-100/92 sm:text-[15px]">
            {description}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onWatchNow(active)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-white px-5 py-2 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            <span>Play</span>
          </button>
          {active.kind === 'Series' && onOpenSeries && (
            <button
              type="button"
              onClick={() => onOpenSeries(active)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/25 bg-black/50 px-4 py-2 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:border-white/55 hover:bg-black/75 cursor-pointer whitespace-nowrap"
            >
              <ListVideo className="h-4 w-4" aria-hidden="true" />
              <span>Seasons &amp; Episodes</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onLike(active)}
            aria-label={isLiked ? `Remove like from ${active.title}` : `Like ${active.title}`}
            aria-pressed={isLiked}
            className={`flex h-10 w-10 items-center justify-center rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isLiked
                ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-300'
                : 'border-white/20 bg-black/45 text-white hover:border-white/50 hover:bg-black/65'
            }`}
          >
            <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onDislike(active)}
            aria-label={isDisliked ? `Remove dislike from ${active.title}` : `Dislike ${active.title}`}
            aria-pressed={isDisliked}
            className={`flex h-10 w-10 items-center justify-center rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isDisliked
                ? 'border-rose-400/70 bg-rose-500/25 text-rose-300'
                : 'border-white/20 bg-black/45 text-white hover:border-white/50 hover:bg-black/65'
            }`}
          >
            <ThumbsDown className={`h-4 w-4 ${isDisliked ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onSave(active)}
            aria-label={isSaved ? `Remove ${active.title} from list` : `Save ${active.title} to list`}
            aria-pressed={isSaved}
            className={`flex h-10 w-10 items-center justify-center rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isSaved
                ? 'border-[#E50914] bg-[#E50914]/30 text-white'
                : 'border-white/20 bg-black/45 text-white hover:border-white/50 hover:bg-black/65'
            }`}
          >
            <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>

      {/* Visible carousel controls & slide indicators */}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            aria-label="Previous featured title"
            className="absolute top-1/2 left-3 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-sm transition-all opacity-65 hover:bg-black/85 hover:opacity-100 group-hover:opacity-100 cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={next}
            aria-label="Next featured title"
            className="absolute top-1/2 right-3 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-sm transition-all opacity-65 hover:bg-black/85 hover:opacity-100 group-hover:opacity-100 cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>

          <div className="absolute right-6 bottom-6 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Resume carousel auto-play' : 'Pause carousel auto-play'}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white/85 ring-1 ring-white/15 backdrop-blur-sm transition-colors hover:bg-black/85 hover:text-white cursor-pointer"
            >
              {paused ? (
                <Play className="h-3 w-3 fill-current pl-0.5" aria-hidden="true" />
              ) : (
                <Pause className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
            <div className="flex items-center gap-1.5">
              {visibleItems.map((item, i) => (
                <button
                  key={item.imdbId}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Go to slide ${i + 1}: ${item.title}`}
                  aria-current={i === safeIndex ? 'true' : undefined}
                  className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                    i === safeIndex
                      ? 'w-7 bg-[#E50914]'
                      : 'w-2 bg-white/35 hover:bg-white/65'
                  }`}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
