import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {Bookmark, ChevronLeft, ChevronRight, Film, Play, ThumbsDown, ThumbsUp} from 'lucide-react';
import type {ImdbEntry, RottenTomatoesScore} from '../types';

export interface SpotlightItem {
  id: string;
  title: string;
  kindLabel: string;
  metaLine: string;
  remainingLabel: string;
  progressPercent?: number;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  accentLabel?: string;
  palette?: [string, string];
  imdbEntry?: ImdbEntry;
  onPlay: () => void;
}

interface SpotlightShelfProps {
  heading: string;
  items: SpotlightItem[];
  likedIds?: Set<string>;
  dislikedIds?: Set<string>;
  savedIds?: Set<string>;
  rtScores?: Record<string, RottenTomatoesScore>;
  onLike?: (item: ImdbEntry) => void;
  onDislike?: (item: ImdbEntry) => void;
  onSave?: (item: ImdbEntry) => void;
}

const FALLBACK_GRADIENTS: Array<[string, string]> = [
  ['#1E1B24', '#7F1D1D'],
  ['#0F172A', '#1E3A5F'],
  ['#1C1917', '#78350F'],
  ['#0C1A1A', '#115E59'],
  ['#1B1624', '#4C1D95'],
];

function getPalette(id: string, custom?: [string, string]): [string, string] {
  if (custom) return custom;
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return FALLBACK_GRADIENTS[Math.abs(hash) % FALLBACK_GRADIENTS.length];
}

function SpotlightArt({
  item,
  expanded,
}: {
  item: SpotlightItem;
  expanded: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const src = expanded
    ? item.backdropUrl || item.posterUrl
    : item.posterUrl || item.backdropUrl;
  const [fromColor, toColor] = getPalette(item.id, item.palette);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={item.title}
        referrerPolicy="no-referrer"
        loading={expanded ? 'eager' : 'lazy'}
        onError={() => setFailed(true)}
        className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
      />
    );
  }

  return (
    <div
      style={{
        background: `linear-gradient(145deg, ${fromColor} 0%, ${toColor} 65%, #050507 100%)`,
      }}
      className="flex h-full w-full flex-col items-start justify-center p-6"
    >
      <Film className="mb-3 h-7 w-7 text-white/40" aria-hidden="true" />
      <span className="font-display line-clamp-2 text-2xl font-bold leading-tight text-white">
        {item.title}
      </span>
    </div>
  );
}

export function SpotlightShelf({
  heading,
  items,
  likedIds,
  dislikedIds,
  savedIds,
  rtScores,
  onLike,
  onDislike,
  onSave,
}: SpotlightShelfProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (activeIndex >= items.length && items.length > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, items.length]);

  if (items.length === 0) return null;

  const activeItem = items[activeIndex] ?? items[0];
  const activeImdb = activeItem.imdbEntry;
  const activeRt = activeImdb ? rtScores?.[activeImdb.imdbId] ?? activeImdb.rtScore ?? null : null;
  const isLiked = activeImdb ? likedIds?.has(activeImdb.imdbId) ?? false : false;
  const isDisliked = activeImdb ? dislikedIds?.has(activeImdb.imdbId) ?? false : false;
  const isSaved = activeImdb ? savedIds?.has(activeImdb.imdbId) ?? false : false;

  const moveFocus = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(items.length - 1, nextIdx));
    setActiveIndex(clamped);
    const el = cardRefs.current[clamped];
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'nearest', inline: 'nearest'});
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveFocus(idx + 1);
      cardRefs.current[Math.min(items.length - 1, idx + 1)]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveFocus(idx - 1);
      cardRefs.current[Math.max(0, idx - 1)]?.focus();
    }
  };

  const scrollShelf = (dir: 'left' | 'right') => {
    const node = scrollerRef.current;
    if (!node) return;
    node.scrollBy({
      left: dir === 'left' ? -Math.round(node.clientWidth * 0.72) : Math.round(node.clientWidth * 0.72),
      behavior: 'smooth',
    });
  };

  return (
    <section aria-label={heading} className="relative">
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-[26px]">
          {heading}
        </h2>
        <div className="hidden items-center gap-1.5 sm:flex">
          <button
            type="button"
            onClick={() => scrollShelf('left')}
            aria-label={`Scroll ${heading} left`}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => scrollShelf('right')}
            aria-label={`Scroll ${heading} right`}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Expandable horizontal row matching the living-room TV interface */}
      <div
        ref={scrollerRef}
        className="no-scrollbar flex items-stretch gap-3.5 overflow-x-auto pb-2 pt-1.5 pl-1 pr-6 snap-x"
      >
        {items.map((item, idx) => {
          const isExpanded = idx === activeIndex;
          const pct =
            typeof item.progressPercent === 'number' && item.progressPercent > 0
              ? Math.max(4, Math.min(100, item.progressPercent))
              : null;

          return (
            <button
              key={item.id}
              ref={(el) => {
                cardRefs.current[idx] = el;
              }}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onFocus={() => setActiveIndex(idx)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              onClick={() => item.onPlay()}
              aria-label={`Play ${item.title}`}
              className={`group relative shrink-0 snap-start overflow-hidden rounded-[10px] bg-[#121214] text-left transition-all duration-200 ease-out focus-visible:outline-none cursor-pointer ${
                isExpanded
                  ? 'h-[260px] w-[82vw] max-w-[600px] ring-[2.5px] ring-white sm:h-[310px] sm:w-[540px] lg:h-[340px] lg:w-[600px]'
                  : 'h-[260px] w-[170px] ring-1 ring-white/10 hover:ring-white/60 sm:h-[310px] sm:w-[205px] lg:h-[340px] lg:w-[225px]'
              }`}
            >
              <SpotlightArt item={item} expanded={isExpanded} />

              {/* Measured bottom gradient scrim for legible title overlay */}
              <div
                className={`absolute inset-0 transition-opacity duration-200 ${
                  isExpanded
                    ? 'bg-gradient-to-t from-black/90 via-black/25 to-transparent'
                    : 'bg-gradient-to-t from-black/88 via-black/20 to-transparent'
                }`}
              />

              {/* Subtle play affordance on hover for expanded tile */}
              {isExpanded && (
                <div className="pointer-events-none absolute top-4 right-4 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100">
                  <Play className="h-5 w-5 fill-current pl-0.5" aria-hidden="true" />
                </div>
              )}

              {/* Bottom-left title block matching reference screenshot */}
              <div
                className={`absolute right-0 bottom-0 left-0 flex flex-col justify-end ${
                  isExpanded ? 'p-5 pb-6 sm:p-6 sm:pb-7' : 'p-3.5 pb-5'
                }`}
              >
                {item.accentLabel && (
                  <span className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.18em] text-white/85 uppercase">
                    <span className="inline-block h-2.5 w-1 rounded-[1px] bg-[#E50914]" aria-hidden="true" />
                    <span>{item.accentLabel}</span>
                  </span>
                )}
                <h3
                  className={`font-display line-clamp-2 font-extrabold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] ${
                    isExpanded
                      ? 'text-2xl leading-[1.05] sm:text-4xl'
                      : 'text-lg leading-[1.08] sm:text-xl'
                  }`}
                >
                  {item.title}
                </h3>
              </div>

              {/* Signature crimson bottom-edge progress bar */}
              {pct !== null && (
                <div className="absolute right-0 bottom-0 left-0 h-[5px] bg-white/30">
                  <div
                    className="h-full bg-[#E50914] transition-[width] duration-300"
                    style={{width: `${pct}%`}}
                  />
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Clean caption strip under the focused/expanded spotlight card */}
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4 pl-1">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-zinc-400">
            <span className="truncate">{activeItem.metaLine}</span>
            {activeImdb && typeof activeImdb.imdbRating === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#F5C518] tabular-nums">
                  IMDb {activeImdb.imdbRating.toFixed(1)}
                </span>
              </>
            )}
            {typeof activeRt?.score === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-medium tabular-nums ${
                    activeRt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  RT {activeRt.score}%
                </span>
              </>
            )}
          </p>
          <p className="mt-0.5 text-[15px] font-semibold text-white">
            {activeItem.remainingLabel}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => activeItem.onPlay()}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-white px-4 py-1.5 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            <span>Play</span>
          </button>

          {activeImdb && onLike && (
            <button
              type="button"
              onClick={() => onLike(activeImdb)}
              aria-label={isLiked ? `Remove like from ${activeImdb.title}` : `Like ${activeImdb.title}`}
              aria-pressed={isLiked}
              className={`flex h-[38px] w-[38px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                isLiked
                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                  : 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/40 hover:text-white'
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
            </button>
          )}
          {activeImdb && onDislike && (
            <button
              type="button"
              onClick={() => onDislike(activeImdb)}
              aria-label={
                isDisliked ? `Remove dislike from ${activeImdb.title}` : `Dislike ${activeImdb.title}`
              }
              aria-pressed={isDisliked}
              className={`flex h-[38px] w-[38px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                isDisliked
                  ? 'border-rose-400/70 bg-rose-500/20 text-rose-300'
                  : 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/40 hover:text-white'
              }`}
            >
              <ThumbsDown className={`h-4 w-4 ${isDisliked ? 'fill-current' : ''}`} />
            </button>
          )}
          {activeImdb && onSave && (
            <button
              type="button"
              onClick={() => onSave(activeImdb)}
              aria-label={
                isSaved ? `Remove ${activeImdb.title} from list` : `Save ${activeImdb.title} to list`
              }
              aria-pressed={isSaved}
              className={`flex h-[38px] w-[38px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                isSaved
                  ? 'border-[#E50914] bg-[#E50914]/20 text-white'
                  : 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/40 hover:text-white'
              }`}
            >
              <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
