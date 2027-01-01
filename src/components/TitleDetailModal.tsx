import {useEffect, useState} from 'react';
import {
  Bookmark,
  Play,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import type {MediaTitle} from '../types';
import {MediaArtwork} from './MediaArtwork';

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

interface TitleDetailModalProps {
  title: MediaTitle;
  hasActiveFtp: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  isInMyList: boolean;
  matchScore?: number | null;
  matchReason?: string;
  onToggleLike: (item: MediaTitle) => void;
  onToggleDislike: (item: MediaTitle) => void;
  onToggleMyList: (item: MediaTitle) => void;
  onWatchEvent: (item: MediaTitle) => void;
  onClose: () => void;
  onUpdate: (updated: MediaTitle) => void;
  onDelete: (id: string) => void;
  onPlayFtpPath: (item: MediaTitle, ftpPath: string, subtitlePath?: string) => void;
  onPlayDirectUrl: (item: MediaTitle, url: string, subtitleUrl?: string) => void;
  onFindAndPlay: (item: MediaTitle) => void;
  onOpenSourcesTab: () => void;
}

export function TitleDetailModal({
  title,
  hasActiveFtp,
  isLiked,
  isDisliked,
  isInMyList,
  matchScore,
  onToggleLike,
  onToggleDislike,
  onToggleMyList,
  onWatchEvent,
  onClose,
  onDelete,
  onPlayFtpPath,
  onPlayDirectUrl,
  onFindAndPlay,
  onOpenSourcesTab,
}: TitleDetailModalProps) {
  const [seasons, setSeasons] = useState<ImdbSeasonGroup[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Fetch real IMDb/Cinemeta seasons & episodes for every series
  useEffect(() => {
    if (title.kind !== 'Series') {
      setSeasons([]);
      return;
    }
    let cancelled = false;
    setLoadingEpisodes(true);
    fetch(
      `/api/series/episodes?title=${encodeURIComponent(title.title)}&year=${encodeURIComponent(
        String(title.year || ''),
      )}`,
    )
      .then((res) => (res.ok ? (res.json() as Promise<{seasons?: ImdbSeasonGroup[]}>) : null))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.seasons) ? data.seasons : [];
        setSeasons(list);
        if (list.length > 0) setSelectedSeason(list[0].season);
      })
      .catch(() => {
        if (!cancelled) setSeasons([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEpisodes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [title.kind, title.title, title.year]);

  const handlePrimaryWatch = () => {
    onWatchEvent(title);
    if (title.serviceId === 'ftp' && title.ftpPath?.trim()) {
      if (hasActiveFtp) {
        onPlayFtpPath(title, title.ftpPath.trim(), title.subtitlePath?.trim() || undefined);
      } else {
        onOpenSourcesTab();
      }
      onClose();
      return;
    }
    if (title.directUrl && /\.(mp4|webm|m4v|mov|mkv)(\?|$)/i.test(title.directUrl)) {
      onPlayDirectUrl(title, title.directUrl, title.subtitleUrl);
      onClose();
      return;
    }
    onFindAndPlay(title);
    onClose();
  };

  const handlePlayEpisode = (ep: ImdbEpisodeItem) => {
    const tag = `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;
    onWatchEvent(title);
    onFindAndPlay({...title, title: `${title.title} ${tag}`});
    onClose();
  };

  const activeSeasonGroup = seasons.find((s) => s.season === selectedSeason) ?? seasons[0] ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[86vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/10 bg-[#121215] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative aspect-[16/7] w-full overflow-hidden bg-[#0A0A0C]">
          <MediaArtwork title={title} variant="backdrop" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#121215] via-[#121215]/35 to-transparent" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute top-3 right-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-zinc-200 transition-colors hover:bg-black hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="absolute right-5 bottom-3 left-5">
            <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-zinc-300">
              {typeof matchScore === 'number' && (
                <>
                  <span className="font-semibold text-emerald-400 tabular-nums">
                    {matchScore}% match
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{title.kind}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{title.year}</span>
              <span aria-hidden="true">·</span>
              <span>{title.genre}</span>
            </p>
            <h2
              id="detail-modal-title"
              className="mt-0.5 text-xl font-bold tracking-tight text-white sm:text-2xl"
            >
              {title.title}
            </h2>
          </div>
        </div>

        <div className="space-y-4 p-5 pt-3">
          {/* Quiet, compact actions bar */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrimaryWatch}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-semibold text-black transition-colors hover:bg-zinc-200 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Play</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleMyList(title)}
                aria-label={isInMyList ? 'Remove from list' : 'Add to list'}
                title={isInMyList ? 'In My List' : 'My List'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isInMyList
                    ? 'border-white/50 bg-white/15 text-white'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isInMyList ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => onToggleLike(title)}
                aria-label="Like"
                title="Like"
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
                onClick={() => onToggleDislike(title)}
                aria-label="Not for me"
                title="Not for me"
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  isDisliked
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
                }`}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onDelete(title.id);
                onClose();
              }}
              aria-label="Remove from library"
              title="Remove"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] text-zinc-500 transition-colors hover:bg-white/5 hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>

          {title.synopsis && (
            <p className="text-[13px] leading-relaxed text-zinc-300">{title.synopsis}</p>
          )}

          {/* IMDb Seasons & Episodes for Series */}
          {title.kind === 'Series' && (
            <div className="space-y-2.5 border-t border-white/10 pt-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">
                  Seasons &amp; Episodes
                </h3>
                {activeSeasonGroup && (
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {activeSeasonGroup.episodes.length} episodes
                  </span>
                )}
              </div>

              {seasons.length > 0 && (
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
                  {seasons.map((s) => {
                    const active = s.season === activeSeasonGroup?.season;
                    return (
                      <button
                        key={s.season}
                        type="button"
                        onClick={() => setSelectedSeason(s.season)}
                        className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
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

              {loadingEpisodes ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-14 animate-pulse rounded-lg bg-white/5" />
                  ))}
                </div>
              ) : activeSeasonGroup && activeSeasonGroup.episodes.length > 0 ? (
                <ul className="max-h-60 divide-y divide-white/8 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0B0E]">
                  {activeSeasonGroup.episodes.map((ep) => (
                    <li key={`${ep.season}-${ep.episode}`}>
                      <button
                        type="button"
                        onClick={() => handlePlayEpisode(ep)}
                        className="group flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:bg-white/6 cursor-pointer"
                      >
                        <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded bg-zinc-900">
                          {ep.thumbnail ? (
                            <img
                              src={ep.thumbnail}
                              alt={`S${ep.season}E${ep.episode}`}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[10px] font-semibold text-zinc-500">
                              E{ep.episode}
                            </div>
                          )}
                          <div className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-hover:opacity-100">
                            <Play className="h-3.5 w-3.5 fill-current text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-white">
                            <span className="mr-1.5 text-zinc-500 tabular-nums">{ep.episode}.</span>
                            {ep.title}
                          </p>
                          {ep.description && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                              {ep.description}
                            </p>
                          )}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-zinc-500">
                  No IMDb episode guide found for this title — click Play to search your FTP servers.
                </p>
              )}
            </div>
          )}

          <p className="text-[11px] text-zinc-500">
            Streams from your configured FTP servers · Auto English subtitles from multiple sources
          </p>
        </div>
      </div>
    </div>
  );
}
