import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Bookmark,
  Film,
  Loader2,
  Play,
  Plus,
  Search,
  Star,
  Subtitles,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import {BDIX_PORTALS, getSourceById} from '../data/catalog';
import type {
  ActiveFtpSession,
  ImdbEntry,
  MediaKind,
  MediaTitle,
  RottenTomatoesScore,
} from '../types';
import {ImdbPoster} from './ImdbCarousel';
import {MediaArtwork} from './MediaArtwork';

export interface LiveFtpHit {
  id: string;
  source: string;
  sourceType: 'raw-ftp' | 'http-portal';
  title: string;
  name: string;
  kind: MediaKind;
  year: number | null;
  quality: string | null;
  url?: string;
  streamUrl?: string;
  ftpPath?: string;
  subtitlePath?: string;
  subtitleUrl?: string;
  size?: number;
  ext: string;
  score?: number;
}

interface PortalStatus {
  source: string;
  status: string;
  count: number;
}

interface FtpSearchOverlayProps {
  isOpen: boolean;
  initialQuery?: string;
  selectedImdb?: ImdbEntry | null;
  autoPlayFirstMatch?: boolean;
  onClose: () => void;
  catalog: MediaTitle[];
  activeSession: ActiveFtpSession | null;
  likedImdbIds: Set<string>;
  dislikedImdbIds: Set<string>;
  savedImdbIds: Set<string>;
  rtScores: Record<string, RottenTomatoesScore>;
  onSelectLibraryTitle: (item: MediaTitle) => void;
  onPlayLiveHit: (hit: LiveFtpHit, meta?: {imdb?: ImdbEntry | null; autoPicked?: boolean}) => void;
  onAddLiveHit: (hit: LiveFtpHit) => void;
  onLikeImdb: (item: ImdbEntry) => void;
  onDislikeImdb: (item: ImdbEntry) => void;
  onSaveImdbToList: (item: ImdbEntry) => void;
  onRtScoreLoaded: (imdbId: string, score: RottenTomatoesScore) => void;
}

export function FtpSearchOverlay({
  isOpen,
  initialQuery = '',
  selectedImdb = null,
  autoPlayFirstMatch = false,
  onClose,
  catalog,
  activeSession,
  likedImdbIds,
  dislikedImdbIds,
  savedImdbIds,
  rtScores,
  onSelectLibraryTitle,
  onPlayLiveHit,
  onAddLiveHit,
  onLikeImdb,
  onDislikeImdb,
  onSaveImdbToList,
  onRtScoreLoaded,
}: FtpSearchOverlayProps) {
  const [query, setQuery] = useState('');
  const [activeImdb, setActiveImdb] = useState<ImdbEntry | null>(null);
  const [shouldAutoPlay, setShouldAutoPlay] = useState(false);
  const [imdbSuggestions, setImdbSuggestions] = useState<ImdbEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [liveHits, setLiveHits] = useState<LiveFtpHit[]>([]);
  const [portalStatuses, setPortalStatuses] = useState<PortalStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const autoPlayedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const startQ = initialQuery || selectedImdb?.title || '';
      setQuery(startQ);
      setActiveImdb(selectedImdb || null);
      setShouldAutoPlay(Boolean(autoPlayFirstMatch || selectedImdb));
      autoPlayedForRef.current = null;
      setLiveHits([]);
      setPortalStatuses([]);
      setError(null);
      setSearchedQuery('');
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen, initialQuery, selectedImdb, autoPlayFirstMatch]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Fetch Rotten Tomatoes score for the selected IMDb title if not yet loaded
  useEffect(() => {
    if (!isOpen || !activeImdb) return;
    if (rtScores[activeImdb.imdbId]) return;
    const controller = new AbortController();
    const params = new URLSearchParams({title: activeImdb.title});
    if (activeImdb.year) params.set('year', String(activeImdb.year));
    fetch(`/api/rotten-tomatoes/score?${params.toString()}`, {signal: controller.signal})
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RottenTomatoesScore | null) => {
        if (data) onRtScoreLoaded(activeImdb.imdbId, data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen, activeImdb, rtScores, onRtScoreLoaded]);

  const libraryMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return catalog.filter((item) => {
      const hay = `${item.title} ${item.genre} ${item.kind} ${item.year} ${
        item.sourcePortal || ''
      }`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [catalog, query]);

  // Fetch live IMDb autocomplete suggestions while typing
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setImdbSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/imdb/suggest?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        setImdbSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      } catch {
        // Ignore aborted or transient autocomplete errors
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  // Automatic search across all FTP servers — auto-opens best match in the in-house player!
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setLiveHits([]);
      setPortalStatuses([]);
      setError(null);
      setSearching(false);
      setSearchedQuery('');
      return;
    }

    const controller = new AbortController();
    const delay = shouldAutoPlay ? 60 : 280;
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const res = await fetch('/api/ftp/search', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          signal: controller.signal,
          body: JSON.stringify({
            query: trimmed,
            year: activeImdb?.year ?? undefined,
            kind: activeImdb?.kind ?? undefined,
            token: activeSession?.token || undefined,
            portals: BDIX_PORTALS.map((p) => p.baseUrl),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Could not search FTP servers.');
          setLiveHits([]);
          setSearchedQuery(trimmed);
          return;
        }
        const hits: LiveFtpHit[] = Array.isArray(data.results) ? data.results : [];
        const statuses: PortalStatus[] = Array.isArray(data.portals) ? data.portals : [];
        setLiveHits(hits);
        setPortalStatuses(statuses);
        setSearchedQuery(trimmed);

        // Automatically open & play the best matching file right inside the in-house webapp player!
        const autoKey = `${trimmed.toLowerCase()}|${activeImdb?.imdbId ?? ''}`;
        if (shouldAutoPlay && autoPlayedForRef.current !== autoKey) {
          const best = (data.bestMatch as LiveFtpHit | null) ?? hits[0] ?? null;
          if (best) {
            autoPlayedForRef.current = autoKey;
            setShouldAutoPlay(false);
            onPlayLiveHit(best, {imdb: activeImdb, autoPicked: true});
            onClose();
            return;
          }
          // Fall back to a matching playable item in the saved library if one exists
          const directLib = libraryMatches.find(
            (item) =>
              Boolean(item.directUrl) || (Boolean(item.ftpPath) && Boolean(activeSession)),
          );
          if (directLib) {
            autoPlayedForRef.current = autoKey;
            setShouldAutoPlay(false);
            onPlayLiveHit(
              {
                id: directLib.id,
                source: directLib.sourcePortal || 'Library',
                sourceType: directLib.ftpPath ? 'raw-ftp' : 'http-portal',
                title: directLib.title,
                name: directLib.title,
                kind: directLib.kind,
                year: directLib.year,
                quality: directLib.quality ?? null,
                url: directLib.directUrl,
                ftpPath: directLib.ftpPath,
                subtitlePath: directLib.subtitlePath,
                subtitleUrl: directLib.subtitleUrl,
                ext: '.mp4',
              },
              {imdb: activeImdb, autoPicked: true},
            );
            onClose();
            return;
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError('Unable to reach the FTP search service.');
      } finally {
        setSearching(false);
      }
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    isOpen,
    query,
    activeImdb,
    activeSession,
    shouldAutoPlay,
    libraryMatches,
    onPlayLiveHit,
    onClose,
  ]);

  if (!isOpen) return null;

  const trimmedQuery = query.trim();
  const activeRt = activeImdb ? rtScores[activeImdb.imdbId] ?? activeImdb.rtScore ?? null : null;
  const activeLiked = activeImdb ? likedImdbIds.has(activeImdb.imdbId) : false;
  const activeDisliked = activeImdb ? dislikedImdbIds.has(activeImdb.imdbId) : false;
  const activeSaved = activeImdb ? savedImdbIds.has(activeImdb.imdbId) : false;

  const handlePickSuggestion = (entry: ImdbEntry) => {
    autoPlayedForRef.current = null;
    setActiveImdb(entry);
    setQuery(entry.title);
    setShouldAutoPlay(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0A0A0C]/95 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Search movies and play automatically from FTP"
      onClick={onClose}
    >
      <div
        className="border-b border-[#27272E] bg-[#0A0A0C]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-6 py-4 lg:px-10">
          <Search className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShouldAutoPlay(false);
              if (
                activeImdb &&
                e.target.value.trim().toLowerCase() !== activeImdb.title.toLowerCase()
              ) {
                setActiveImdb(null);
              }
            }}
            placeholder="Search any movie or show — pick a suggestion to auto-play from FTP..."
            className="min-h-[42px] flex-1 bg-transparent text-base text-white placeholder:text-zinc-500 focus:outline-none sm:text-lg"
          />
          {searching && (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#E11D48]" aria-hidden="true" />
          )}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveImdb(null);
                setShouldAutoPlay(false);
              }}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 hover:bg-[#1C1C21] hover:text-white cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#27272E] bg-[#1C1C21] text-white transition-colors hover:bg-[#27272E] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        className="mx-auto w-full max-w-[1440px] flex-1 overflow-y-auto px-6 py-8 lg:px-10"
        onClick={(e) => e.stopPropagation()}
      >
        {trimmedQuery.length < 2 ? (
          <div className="space-y-3 py-12">
            <p className="text-base text-zinc-300">
              Type a movie or show name, then click any suggestion — Framevault will search your
              FTP servers automatically and open the best match right inside the player.
            </p>
            <p className="text-xs text-zinc-500">
              Auto-loads FTP sidecar subtitles first, then searches OpenSubtitles v3, SubDL, YIFY,
              and Podnapisi if missing. Press Esc to close.
            </p>
          </div>
        ) : (
          <div className="space-y-9">
            {/* Active IMDb Title Status Card (No external FTP portal links) */}
            {activeImdb && (
              <section className="flex flex-col gap-5 rounded-2xl border border-[#27272E] bg-[#141417] p-5 sm:flex-row sm:items-center">
                <div className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl border border-[#27272E] bg-[#0A0A0C]">
                  <ImdbPoster item={activeImdb} />
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    {typeof activeImdb.imdbRating === 'number' && (
                      <>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#F5C518] tabular-nums">
                          <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          IMDb {activeImdb.imdbRating.toFixed(1)}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    {typeof activeRt?.score === 'number' && (
                      <>
                        <span
                          className={`font-semibold tabular-nums ${
                            activeRt.score >= 60 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          Rotten Tomatoes {activeRt.score}%
                          {activeRt.certified ? ' Certified Fresh' : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>{activeImdb.kind}</span>
                    {activeImdb.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{activeImdb.year}</span>
                      </>
                    )}
                    {activeImdb.genres.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeImdb.genres.slice(0, 3).join(' / ')}</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-2xl font-bold tracking-tight text-white">
                    {activeImdb.title}
                  </h2>
                  {activeImdb.synopsis && (
                    <p className="line-clamp-2 max-w-3xl text-sm leading-relaxed text-zinc-300">
                      {activeImdb.synopsis}
                    </p>
                  )}

                  {searching && shouldAutoPlay && (
                    <p className="inline-flex items-center gap-2 text-sm font-medium text-rose-300">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Searching FTP servers automatically to start playback…</span>
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        autoPlayedForRef.current = null;
                        setShouldAutoPlay(true);
                      }}
                      disabled={searching}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#F43F5E] disabled:opacity-60 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>{searching ? 'Searching…' : 'Search & Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onLikeImdb(activeImdb)}
                      aria-pressed={activeLiked}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeLiked
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                          : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
                      }`}
                    >
                      <ThumbsUp className={`h-3.5 w-3.5 ${activeLiked ? 'fill-current' : ''}`} />
                      <span>{activeLiked ? 'Liked' : 'Like'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDislikeImdb(activeImdb)}
                      aria-pressed={activeDisliked}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeDisliked
                          ? 'border-rose-400/70 bg-rose-500/20 text-rose-300'
                          : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
                      }`}
                    >
                      <ThumbsDown
                        className={`h-3.5 w-3.5 ${activeDisliked ? 'fill-current' : ''}`}
                      />
                      <span>{activeDisliked ? 'Disliked' : 'Dislike'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSaveImdbToList(activeImdb)}
                      aria-pressed={activeSaved}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeSaved
                          ? 'border-[#E11D48]/70 bg-[#E11D48]/15 text-rose-200'
                          : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${activeSaved ? 'fill-current' : ''}`} />
                      <span>{activeSaved ? 'Saved' : 'Save to Library'}</span>
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Live IMDb Suggestions — click any suggestion to auto-search FTP & play in-house */}
            {imdbSuggestions.length > 0 && (
              <section>
                <h3 className="mb-3 text-sm font-semibold text-zinc-300">
                  IMDb Suggestions — click to auto-search FTP &amp; play
                </h3>
                <div className="shelf-scroll flex gap-3 overflow-x-auto pb-2">
                  {imdbSuggestions.map((entry) => (
                    <button
                      key={entry.imdbId}
                      type="button"
                      onClick={() => handlePickSuggestion(entry)}
                      className={`group flex w-64 shrink-0 items-center gap-3 rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                        activeImdb?.imdbId === entry.imdbId
                          ? 'border-[#E11D48] bg-[#1C1C21]'
                          : 'border-[#27272E] bg-[#141417] hover:border-zinc-500 hover:bg-[#1C1C21]'
                      }`}
                    >
                      <div className="aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-lg bg-[#0A0A0C]">
                        <ImdbPoster item={entry} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white group-hover:text-rose-300">
                          {entry.title}
                        </p>
                        <p className="truncate text-xs text-zinc-400">
                          {entry.kind}
                          {entry.year ? ` · ${entry.year}` : ''}
                        </p>
                      </div>
                      <Play className="h-4 w-4 shrink-0 text-zinc-500 group-hover:text-[#E11D48]" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Live FTP Server Hits */}
            <section>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-300">
                  FTP Matches for &ldquo;{trimmedQuery}&rdquo; ({liveHits.length})
                </h3>
                {searching && (
                  <span className="text-xs text-zinc-500">Scanning FTP servers…</span>
                )}
              </div>

              {error && (
                <p className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                  {error}
                </p>
              )}

              {liveHits.length > 0 ? (
                <ul className="divide-y divide-[#27272E] rounded-2xl border border-[#27272E] bg-[#141417]">
                  {liveHits.map((hit, idx) => (
                    <li
                      key={hit.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-[#1C1C21]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Film className="h-4 w-4 shrink-0 text-[#E11D48]" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">
                            {idx === 0 && (
                              <span className="mr-2 font-semibold text-emerald-400">Best ·</span>
                            )}
                            {hit.title}
                          </p>
                          <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-zinc-400">
                            <span className="text-rose-300">{hit.source}</span>
                            <span>· {hit.kind}</span>
                            {hit.year && <span>· {hit.year}</span>}
                            {hit.quality && <span>· {hit.quality}</span>}
                            {(hit.subtitlePath || hit.subtitleUrl) && (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <Subtitles className="h-3 w-3" aria-hidden="true" />
                                FTP sub
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onAddLiveHit(hit)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#27272E] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onPlayLiveHit(hit, {imdb: activeImdb});
                            onClose();
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#E11D48] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F43F5E] cursor-pointer"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          <span>Play Here</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                !searching &&
                searchedQuery && (
                  <div className="space-y-2 rounded-xl border border-[#27272E] bg-[#141417] px-5 py-6 text-sm text-zinc-400">
                    <p>
                      No playable file matched &ldquo;{searchedQuery}&rdquo; on your reachable FTP
                      servers.
                    </p>
                    <p className="text-xs text-zinc-500">
                      Private ISP/BDIX FTP servers cannot be scanned from a hosted cloud preview.
                      Run Framevault locally on your ISP network with{' '}
                      <span className="font-mono text-zinc-300">ALLOW_LAN_INDEX=true</span> or
                      connect a raw FTP server in the FTP Servers tab so playback starts here
                      automatically.
                    </p>
                  </div>
                )
              )}

              {portalStatuses.length > 0 && (
                <div className="mt-4 space-y-1 text-xs text-zinc-500">
                  {portalStatuses.map((ps, idx) => (
                    <p key={`${ps.source}-${idx}`} className="font-mono">
                      {ps.source} · {ps.status} ({ps.count} matches)
                    </p>
                  ))}
                </div>
              )}
            </section>

            {/* Instant Library Matches */}
            {libraryMatches.length > 0 && (
              <section>
                <h3 className="mb-4 text-sm font-semibold text-zinc-300">
                  In Your Saved Library ({libraryMatches.length})
                </h3>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  {libraryMatches.map((item) => {
                    const src = getSourceById(item.serviceId);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectLibraryTitle(item);
                          onClose();
                        }}
                        className="group flex flex-col text-left cursor-pointer"
                      >
                        <div className="aspect-[3/4] w-full overflow-hidden rounded-xl border border-[#27272E] bg-[#141417] transition-transform duration-200 group-hover:-translate-y-1">
                          <MediaArtwork title={item} />
                        </div>
                        <p className="mt-2 truncate text-sm font-semibold text-white group-hover:text-rose-300">
                          {item.title}
                        </p>
                        <p className="truncate text-xs text-zinc-400">
                          {src.shortName} · <span className="tabular-nums">{item.year}</span>
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
