import {useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {getSourceById} from '../data/catalog';
import type {MediaTitle} from '../types';
import {MediaArtwork} from './MediaArtwork';

interface MediaCarouselProps {
  heading: string;
  subtitle?: string;
  items: Array<{item: MediaTitle; matchScore?: number | null; reason?: string}>;
  onSelect: (item: MediaTitle) => void;
}

export function MediaCarousel({heading, subtitle, items, onSelect}: MediaCarouselProps) {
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
          <h2 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
            {heading}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>}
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
          className="no-scrollbar flex gap-3.5 overflow-x-auto pb-2 pt-1 snap-x snap-mandatory"
        >
          {items.map(({item, matchScore, reason}) => {
            const svc = getSourceById(item.serviceId);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item)}
                className="group flex w-[172px] shrink-0 snap-start flex-col text-left focus-visible:outline-none sm:w-[202px] cursor-pointer"
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[10px] bg-[#121214] ring-1 ring-white/10 transition-all duration-200 group-hover:ring-2 group-hover:ring-white group-focus-visible:ring-2 group-focus-visible:ring-white">
                  <MediaArtwork title={item} />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/15 to-transparent" />
                  <div className="absolute right-0 bottom-0 left-0 p-3 pb-3.5">
                    <h3 className="font-display line-clamp-2 text-[15px] font-bold leading-tight text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 truncate text-[11px] font-medium text-zinc-300/90 tabular-nums">
                      {typeof matchScore === 'number' ? `${matchScore}% · ` : ''}
                      {svc.shortName} · {item.year}
                    </p>
                    {reason && typeof matchScore === 'number' && (
                      <p className="mt-0.5 truncate text-[10px] text-zinc-400">{reason}</p>
                    )}
                  </div>
                  {typeof item.progressPercent === 'number' && item.progressPercent > 0 && (
                    <div className="absolute right-0 bottom-0 left-0 h-[4px] bg-white/30">
                      <div
                        className="h-full bg-[#E50914]"
                        style={{width: `${Math.min(100, item.progressPercent)}%`}}
                      />
                    </div>
                  )}
                </div>
              </button>
            );
          })}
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
