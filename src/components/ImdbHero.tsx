import {useEffect, useState} from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Play,
  Star,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type {ImdbEntry, RottenTomatoesScore} from '../types';
import {ImdbPoster} from './ImdbCarousel';

interface ImdbHeroProps {
  items: ImdbEntry[];
  likedImdbIds: Set<string>;
  dislikedImdbIds: Set<string>;
  savedImdbIds: Set<string>;
  rtScores: Record<string, RottenTomatoesScore>;
  onWatchNow: (item: ImdbEntry) => void;
  onLike: (item: ImdbEntry) => void;
  onDislike: (item: ImdbEntry) => void;
  onSaveToList: (item: ImdbEntry) => void;
}

export function ImdbHero({
  items,
  likedImdbIds,
  dislikedImdbIds,
  savedImdbIds,
  rtScores,
  onWatchNow,
  onLike,
  onDislike,
  onSaveToList,
}: ImdbHeroProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [items.length]);

  useEffect(() => {
    if (items.length <= 1) return;
    const timer = setInterval(() => {
      setIndex((prev) => (prev + 1) % items.length);
    }, 9000);
    return () => clearInterval(timer);
  }, [items.length]);

  if (items.length === 0) return null;

  const current = items[index % items.length];
  const isSaved = savedImdbIds.has(current.imdbId);
  const isLiked = likedImdbIds.has(current.imdbId);
  const isDisliked = dislikedImdbIds.has(current.imdbId);
  const rt = rtScores[current.imdbId] ?? current.rtScore ?? null;

  return (
    <section className="relative overflow-hidden border-b border-[#27272E]">
      <div className="relative mx-auto max-w-[1440px]">
        <div className="relative aspect-[16/9] max-h-[600px] min-h-[410px] w-full overflow-hidden">
          <ImdbPoster key={current.imdbId} item={current} variant="backdrop" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0C] via-[#0A0A0C]/82 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0C] via-transparent to-[#0A0A0C]/45" />

          <div className="absolute inset-0 flex items-end px-6 pb-12 sm:items-center sm:pb-0 lg:px-10">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-200">
                {typeof current.imdbRating === 'number' && (
                  <>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#F5C518] tabular-nums">
                      <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      IMDb {current.imdbRating.toFixed(1)}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {typeof rt?.score === 'number' && (
                  <>
                    <span
                      className={`font-semibold tabular-nums ${
                        rt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      RT {rt.score}%{rt.certified ? ' Certified Fresh' : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{current.kind}</span>
                {current.year && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{current.year}</span>
                  </>
                )}
                {current.runtime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{current.runtime}</span>
                  </>
                )}
                {current.genres.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{current.genres.slice(0, 3).join(' / ')}</span>
                  </>
                )}
              </div>

              <h1
                className="mt-3 text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl"
                style={{textWrap: 'balance'}}
              >
                {current.title}
              </h1>

              {current.synopsis && (
                <p className="mt-4 line-clamp-3 max-w-xl text-[15px] leading-relaxed text-zinc-200">
                  {current.synopsis}
                </p>
              )}

              <div className="mt-7 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onWatchNow(current)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#E11D48] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer whitespace-nowrap"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Watch Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSaveToList(current)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/25 bg-black/45 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-black/70 cursor-pointer whitespace-nowrap"
                >
                  <Bookmark
                    className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isSaved ? 'Saved' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLike(current)}
                  aria-label={`Like ${current.title}`}
                  aria-pressed={isLiked}
                  className={`inline-flex min-h-[44px] w-11 items-center justify-center rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
                    isLiked
                      ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-300'
                      : 'border-white/25 bg-black/45 text-white hover:bg-black/70'
                  }`}
                >
                  <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onDislike(current)}
                  aria-label={`Dislike ${current.title}`}
                  aria-pressed={isDisliked}
                  className={`inline-flex min-h-[44px] w-11 items-center justify-center rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
                    isDisliked
                      ? 'border-rose-400/70 bg-rose-500/25 text-rose-300'
                      : 'border-white/25 bg-black/45 text-white hover:bg-black/70'
                  }`}
                >
                  <ThumbsDown className={`h-4 w-4 ${isDisliked ? 'fill-current' : ''}`} />
                </button>
                {rt?.url ? (
                  <a
                    href={rt.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/25 bg-black/45 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-black/70 whitespace-nowrap"
                  >
                    <span>Rotten Tomatoes</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <a
                    href={`https://www.imdb.com/title/${encodeURIComponent(current.imdbId)}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/25 bg-black/45 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-black/70 whitespace-nowrap"
                  >
                    <span>IMDb</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {items.length > 1 && (
            <div className="absolute right-6 bottom-5 flex items-center gap-2 lg:right-10">
              <button
                type="button"
                onClick={() => setIndex((prev) => (prev - 1 + items.length) % items.length)}
                aria-label="Previous featured title"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/80 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-1.5 px-1">
                {items.map((entry, idx) => (
                  <button
                    key={entry.imdbId}
                    type="button"
                    onClick={() => setIndex(idx)}
                    aria-label={`Show ${entry.title}`}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      idx === index % items.length
                        ? 'w-6 bg-[#E11D48]'
                        : 'w-1.5 bg-white/40 hover:bg-white/75'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => setIndex((prev) => (prev + 1) % items.length)}
                aria-label="Next featured title"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/80 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
