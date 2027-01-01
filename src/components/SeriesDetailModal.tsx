import {useEffect, useState} from 'react';
import {Bookmark, Play, ThumbsDown, ThumbsUp, X} from 'lucide-react';
import type {ImdbEntry, RottenTomatoesScore} from '../types';

interface ImdbEpisodeItem {
  season: number;
  episode: number;
  title: string;
  description: string;
  thumbnail: string | null;
  released: string | null;
}

interface ImdbSeasonGroup {
  season: number;
  episodes: ImdbEpisodeItem[];
}

interface SeriesDetailModalProps {
  entry: ImdbEntry;
  isLiked: boolean;
  isDisliked: boolean;
  isSaved: boolean;
  rtScore?: RottenTomatoesScore | null;
  onPlayEpisode: (entry: ImdbEntry, season?: number, episode?: number) => void;
  onLike: (entry: ImdbEntry) => void;
  onDislike: (entry: ImdbEntry) => void;
  onSave: (entry: ImdbEntry) => void;
  onClose: () => void;
}

function formatAirDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
}

export function SeriesDetailModal({
  entry,
  isLiked,
  isDisliked,
  isSaved,
  rtScore,
  onPlayEpisode,
  onLike,
  onDislike,
  onSave,
  onClose,
}: SeriesDetailModalProps) {
  const [seasons, setSeasons] = useState<ImdbSeasonGroup[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [description, setDescription] = useState<string>(entry.synopsis || '');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(
      `/api/series/episodes?imdbId=${encodeURIComponent(entry.imdbId)}&title=${encodeURIComponent(
        entry.title,
      )}&year=${encodeURIComponent(String(entry.year || ''))}`,
    )
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              description?: string | null;
              seasons?: ImdbSeasonGroup[];
            }>)
          : null,
      )
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.seasons) ? data.seasons : [];
        setSeasons(list);
        if (list.length > 0) setSelectedSeason(list[0].season);
        if (data?.description) setDescription(data.description);
      })
      .catch(() => {
        if (!cancelled) setSeasons([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [entry.imdbId, entry.title, entry.year]);

  const activeSeason = seasons.find((s) => s.season === selectedSeason) ?? seasons[0] ?? null;
  const firstEp = activeSeason?.episodes?.[0] ?? null;
  const banner = entry.backdropUrl || entry.posterUrl;
  const rt = rtScore ?? entry.rtScore ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="series-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121215] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact series banner */}
        <div className="relative aspect-[16/7] w-full shrink-0 overflow-hidden bg-[#0A0A0C]">
          {banner && (
            <img
              src={banner}
              alt={entry.title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover object-[center_22%]"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#121215] via-[#121215]/45 to-transparent" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close series"
            className="absolute top-3 right-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-zinc-200 transition-colors hover:bg-black hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="absolute right-5 bottom-3 left-5">
            <p className="flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-zinc-300 tabular-nums">
              <span>Series</span>
              {entry.year && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{entry.year}</span>
                </>
              )}
              {seasons.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {seasons.length} {seasons.length === 1 ? 'Season' : 'Seasons'}
                  </span>
                </>
              )}
              {typeof entry.imdbRating === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F5C518]">IMDb {entry.imdbRating.toFixed(1)}</span>
                </>
              )}
              {typeof rt?.score === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={rt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'}>
                    RT {rt.score}%
                  </span>
                </>
              )}
            </p>
            <h2
              id="series-modal-title"
              className="font-display mt-0.5 text-2xl font-bold tracking-tight text-white sm:text-3xl"
            >
              {entry.title}
            </h2>
          </div>
        </div>

        {/* Scrollable body: compact actions, overview, seasons list & episode list */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onPlayEpisode(entry, firstEp?.season ?? 1, firstEp?.episode ?? 1);
                  onClose();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-semibold text-black transition-colors hover:bg-zinc-200 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>
                  {firstEp ? `Play S${firstEp.season} E${firstEp.episode}` : 'Play'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onSave(entry)}
                aria-label={isSaved ? 'Remove from list' : 'Save to list'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isSaved
                    ? 'border-white/50 bg-white/15 text-white'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isSaved ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => onLike(entry)}
                aria-label="Like"
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isLiked
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDislike(entry)}
                aria-label="Not for me"
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isDisliked
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="text-[11px] text-zinc-500">
              English subtitles auto-loaded from multiple sources
            </span>
          </div>

          {description && (
            <p className="text-[13px] leading-relaxed text-zinc-300">{description}</p>
          )}

          {/* Seasons list + Episodes list */}
          <div className="space-y-3 border-t border-white/10 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">
                Seasons &amp; Episodes
              </h3>
              {activeSeason && (
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {activeSeason.episodes.length} episodes
                </span>
              )}
            </div>

            {seasons.length > 0 && (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
                {seasons.map((s) => {
                  const active = s.season === activeSeason?.season;
                  return (
                    <button
                      key={s.season}
                      type="button"
                      onClick={() => setSelectedSeason(s.season)}
                      className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-white bg-white text-black font-semibold'
                          : 'border-white/12 bg-white/[0.04] text-zinc-300 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      Season {s.season}
                    </button>
                  );
                })}
              </div>
            )}

            {loading ? (
              <div className="space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-xl bg-white/5" />
                ))}
              </div>
            ) : activeSeason && activeSeason.episodes.length > 0 ? (
              <ul className="divide-y divide-white/8 overflow-hidden rounded-xl border border-white/10 bg-[#0B0B0E]">
                {activeSeason.episodes.map((ep) => {
                  const airDate = formatAirDate(ep.released);
                  return (
                    <li key={`${ep.season}-${ep.episode}`}>
                      <button
                        type="button"
                        onClick={() => {
                          onPlayEpisode(entry, ep.season, ep.episode);
                          onClose();
                        }}
                        className="group flex w-full items-start gap-3 p-3 text-left transition-colors hover:bg-white/[0.06] cursor-pointer"
                      >
                        <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                          {ep.thumbnail ? (
                            <img
                              src={ep.thumbnail}
                              alt={`S${ep.season}E${ep.episode}`}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs font-semibold text-zinc-500">
                              E{ep.episode}
                            </div>
                          )}
                          <div className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-hover:opacity-100">
                            <Play className="h-4 w-4 fill-current text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="truncate text-xs font-semibold text-white">
                              <span className="mr-1.5 text-zinc-500 tabular-nums">
                                E{ep.episode}.
                              </span>
                              {ep.title}
                            </p>
                            {airDate && (
                              <span className="shrink-0 text-[10px] text-zinc-500 tabular-nums">
                                {airDate}
                              </span>
                            )}
                          </div>
                          {ep.description && (
                            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                              {ep.description}
                            </p>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-zinc-500">
                Episode guide unavailable right now — click Play above to search your FTP servers.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
