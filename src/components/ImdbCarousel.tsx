import {useEffect, useRef, useState} from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Film,
  Play,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {ImdbEntry, RottenTomatoesScore} from '../types';

export interface CardPrefProps {
  likedIds?: Set<string>;
  dislikedIds?: Set<string>;
  savedIds?: Set<string>;
  rtScores?: Record<string, RottenTomatoesScore>;
  onLike?: (item: ImdbEntry) => void;
  onDislike?: (item: ImdbEntry) => void;
  onSave?: (item: ImdbEntry) => void;
}

interface ImdbPosterCardProps extends CardPrefProps {
  item: ImdbEntry;
  rank?: number;
  showUpcomingDate?: boolean;
  onSelect: (item: ImdbEntry) => void;
}

const FALLBACK_GRADIENTS: Array<[string, string]> = [
  ['#1E1B24', '#7F1D1D'],
  ['#111827', '#1E3A5F'],
  ['#1A1814', '#78350F'],
  ['#141A1A', '#115E59'],
  ['#1B1624', '#4C1D95'],
];

function getGradient(id: string): [string, string] {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return FALLBACK_GRADIENTS[Math.abs(hash) % FALLBACK_GRADIENTS.length];
}

function formatReleaseDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
}

export function ImdbPoster({
  item,
  variant = 'poster',
}: {
  item: ImdbEntry;
  variant?: 'poster' | 'backdrop';
}) {
  const [failed, setFailed] = useState(false);
  const src = variant === 'backdrop' ? item.backdropUrl || item.posterUrl : item.posterUrl;
  const [fromColor, toColor] = getGradient(item.imdbId);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={`${item.title} ${variant === 'backdrop' ? 'backdrop' : 'poster'}`}
        referrerPolicy="no-referrer"
        loading={variant === 'backdrop' ? 'eager' : 'lazy'}
        onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
      />
    );
  }

  return (
    <div
      style={{
        background: `linear-gradient(145deg, ${fromColor} 0%, ${toColor} 65%, #000000 100%)`,
      }}
      className="flex h-full w-full flex-col justify-between p-4"
    >
      <div className="flex items-center justify-between text-[11px] text-white/70">
        <span>{item.kind}</span>
        {item.year && <span className="tabular-nums">{item.year}</span>}
      </div>
      <div className="my-auto space-y-1.5">
        <Film className="h-5 w-5 text-white/45" aria-hidden="true" />
        <p className="font-display line-clamp-3 text-base font-semibold leading-snug text-white">
          {item.title}
        </p>
      </div>
      <div className="truncate text-[11px] text-white/60">
        {item.genres.slice(0, 2).join(' · ') || item.kind}
      </div>
    </div>
  );
}

export function ImdbPosterCard({
  item,
  rank,
  showUpcomingDate = false,
  likedIds,
  dislikedIds,
  savedIds,
  rtScores,
  onLike,
  onDislike,
  onSave,
  onSelect,
}: ImdbPosterCardProps) {
  const releaseLabel = showUpcomingDate ? formatReleaseDate(item.released) : null;
  const rt = rtScores?.[item.imdbId] ?? item.rtScore ?? null;
  const isLiked = likedIds?.has(item.imdbId) ?? false;
  const isDisliked = dislikedIds?.has(item.imdbId) ?? false;
  const isSaved = savedIds?.has(item.imdbId) ?? false;

  const metaParts: string[] = [];
  if (typeof item.imdbRating === 'number') metaParts.push(item.imdbRating.toFixed(1));
  if (typeof rt?.score === 'number') metaParts.push(`RT ${rt.score}%`);
  if (releaseLabel) metaParts.push(releaseLabel);
  else if (item.year) metaParts.push(String(item.year));

  return (
    <div
      className={`group relative flex shrink-0 snap-start flex-col text-left ${
        rank ? 'w-[225px] sm:w-[255px]' : 'w-[172px] sm:w-[202px]'
      }`}
    >
      <div className="relative flex w-full items-end">
        {typeof rank === 'number' && (
          <span
            aria-hidden="true"
            className="font-display mr-[-16px] shrink-0 select-none text-[88px] font-extrabold leading-[0.82] tracking-tighter text-transparent tabular-nums transition-colors duration-200 group-hover:text-white/20 sm:text-[104px]"
            style={{WebkitTextStroke: '1.5px rgba(255,255,255,0.32)'}}
          >
            {rank}
          </span>
        )}
        <div
          role="button"
          tabIndex={0}
          onClick={() => onSelect(item)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect(item);
            }
          }}
          aria-label={`Play ${item.title} from FTP servers`}
          className="relative aspect-[2/3] w-full overflow-hidden rounded-[10px] bg-[#121214] ring-1 ring-white/10 transition-all duration-200 hover:ring-2 hover:ring-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
        >
          <ImdbPoster item={item} />

          {/* Clean gradient scrim + title always readable at bottom */}
          <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/92 via-black/25 to-transparent p-3">
            <p className="font-display line-clamp-2 text-[15px] font-bold leading-tight text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
              {item.title}
            </p>
            {metaParts.length > 0 && (
              <p className="mt-0.5 truncate text-[11px] font-medium text-zinc-300/90 tabular-nums">
                {metaParts.join(' · ')}
              </p>
            )}

            {/* Hover/focus quick actions overlaid cleanly without cluttering resting rows */}
            <div className="mt-2 hidden items-center gap-1.5 group-hover:flex group-focus-within:flex">
              <span className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2 text-[11px] font-semibold text-black">
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                Play
              </span>
              {onLike && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLike(item);
                  }}
                  aria-label={isLiked ? `Remove like from ${item.title}` : `Like ${item.title}`}
                  aria-pressed={isLiked}
                  className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                    isLiked
                      ? 'bg-emerald-500/80 text-white'
                      : 'bg-black/65 text-zinc-200 hover:bg-white/25 hover:text-white'
                  }`}
                >
                  <ThumbsUp className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} />
                </button>
              )}
              {onDislike && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDislike(item);
                  }}
                  aria-label={
                    isDisliked ? `Remove dislike from ${item.title}` : `Dislike ${item.title}`
                  }
                  aria-pressed={isDisliked}
                  className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                    isDisliked
                      ? 'bg-rose-500/80 text-white'
                      : 'bg-black/65 text-zinc-200 hover:bg-white/25 hover:text-white'
                  }`}
                >
                  <ThumbsDown className={`h-3.5 w-3.5 ${isDisliked ? 'fill-current' : ''}`} />
                </button>
              )}
              {onSave && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSave(item);
                  }}
                  aria-label={
                    isSaved ? `Remove ${item.title} from library` : `Save ${item.title} to library`
                  }
                  aria-pressed={isSaved}
                  className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                    isSaved
                      ? 'bg-[#E50914] text-white'
                      : 'bg-black/65 text-zinc-200 hover:bg-white/25 hover:text-white'
                  }`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ImdbCarouselProps extends CardPrefProps {
  heading: string;
  subtitle?: string;
  items: ImdbEntry[];
  showRank?: boolean;
  showUpcomingDate?: boolean;
  onSelect: (item: ImdbEntry) => void;
}

export function ImdbCarousel({
  heading,
  subtitle,
  items,
  showRank = false,
  showUpcomingDate = false,
  likedIds,
  dislikedIds,
  savedIds,
  rtScores,
  onLike,
  onDislike,
  onSave,
  onSelect,
}: ImdbCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const syncBounds = () => {
    const node = scrollerRef.current;
    if (!node) return;
    setCanLeft(node.scrollLeft > 8);
    setCanRight(node.scrollLeft + node.clientWidth < node.scrollWidth - 8);
  };

  useEffect(() => {
    syncBounds();
    window.addEventListener('resize', syncBounds);
    return () => window.removeEventListener('resize', syncBounds);
  }, [items.length]);

  if (items.length === 0) return null;

  const scroll = (direction: 'left' | 'right') => {
    const node = scrollerRef.current;
    if (!node) return;
    const distance = Math.max(320, Math.round(node.clientWidth * 0.78));
    node.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <section className="group/row relative space-y-3" aria-roledescription="carousel" aria-label={heading}>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold tracking-tight text-white sm:text-[22px]">
            {heading}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>}
        </div>
        <div className="hidden shrink-0 items-center gap-1 sm:flex">
          <button
            type="button"
            disabled={!canLeft}
            onClick={() => scroll('left')}
            aria-label={`Scroll ${heading} left`}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-25 cursor-pointer disabled:cursor-default"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canRight}
            onClick={() => scroll('right')}
            aria-label={`Scroll ${heading} right`}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-25 cursor-pointer disabled:cursor-default"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative">
        {canLeft && (
          <button
            type="button"
            onClick={() => scroll('left')}
            aria-label={`Previous items in ${heading}`}
            className="absolute top-1/2 left-2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white ring-1 ring-white/20 backdrop-blur-md transition-all opacity-0 group-hover/row:opacity-100 hover:bg-black/95 hover:scale-105 cursor-pointer sm:flex"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={syncBounds}
          className={`no-scrollbar flex overflow-x-auto pb-2 pt-1 snap-x snap-mandatory ${
            showRank ? 'gap-5' : 'gap-3.5'
          }`}
        >
          {items.map((item, idx) => (
            <ImdbPosterCard
              key={item.imdbId}
              item={item}
              rank={showRank ? idx + 1 : undefined}
              showUpcomingDate={showUpcomingDate}
              likedIds={likedIds}
              dislikedIds={dislikedIds}
              savedIds={savedIds}
              rtScores={rtScores}
              onLike={onLike}
              onDislike={onDislike}
              onSave={onSave}
              onSelect={onSelect}
            />
          ))}
        </div>

        {canRight && (
          <button
            type="button"
            onClick={() => scroll('right')}
            aria-label={`Next items in ${heading}`}
            className="absolute top-1/2 right-2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white ring-1 ring-white/20 backdrop-blur-md transition-all opacity-0 group-hover/row:opacity-100 hover:bg-black/95 hover:scale-105 cursor-pointer sm:flex"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
