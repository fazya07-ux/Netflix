import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Download,
  Film,
  HardDrive,
  Home,
  Menu,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Tv,
  X,
} from 'lucide-react';
import {AddTitleModal} from './components/AddTitleModal';
import {ExportsPanel} from './components/ExportsPanel';
import {FeaturedHeroCard} from './components/FeaturedHeroCard';
import {FtpSearchOverlay} from './components/FtpSearchOverlay';
import {ImdbCarousel, ImdbPosterCard} from './components/ImdbCarousel';
import {MediaArtwork} from './components/MediaArtwork';
import {MediaCarousel} from './components/MediaCarousel';
import {MobileHome} from './components/MobileHome';
import {RemotePanel} from './components/RemotePanel';
import {SeriesDetailModal} from './components/SeriesDetailModal';
import {SourcesPanel, type PortalSyncInfo} from './components/SourcesPanel';
import {SpotlightShelf, type SpotlightItem} from './components/SpotlightShelf';
import {TitleDetailModal} from './components/TitleDetailModal';
import {VideoPlayerModal} from './components/VideoPlayerModal';
import {WatchVaultCard} from './components/WatchVaultCard';
import {useRemoteSocket} from './lib/useRemoteSocket';
import {useVoiceControl, type ParsedVoiceAction} from './lib/useVoiceControl';
import {
  BDIX_PORTALS,
  FTP_SOURCES,
  INITIAL_CATALOG,
  getSourceById,
  inferPortalMeta,
} from './data/catalog';
import {triggerFileDownload} from './lib/generators';
import {
  createWatchEvent,
  findSimilarTitles,
  rankCatalogForUser,
} from './lib/recommender';
import type {
  ActiveFtpSession,
  BackendRecommendationsResponse,
  FtpFileEntry,
  FtpServerProfile,
  FtpSourceId,
  ImdbEntry,
  MediaKind,
  MediaTitle,
  RottenTomatoesScore,
  StreamingTrendingResponse,
  WatchEvent,
  WatchedFileRecord,
  WatchVaultPayload,
  WatchVaultStatus,
} from './types';

type TabId = 'discover' | 'sources' | 'remote' | 'exports';
type BrowseFilter =
  | 'all'
  | 'netflix'
  | 'disney'
  | 'hulu'
  | 'prime'
  | 'movies'
  | 'series'
  | 'library';

const CATALOG_KEY = 'framevault_ftp_catalog_v3';
const SERVERS_KEY = 'framevault_ftp_servers_v1';
const EVENTS_KEY = 'framevault_watch_events_v1';
const LIKED_KEY = 'framevault_liked_ids_v1';
const DISLIKED_KEY = 'framevault_disliked_ids_v1';
const MY_LIST_KEY = 'framevault_my_list_v1';
const IMDB_LIKED_KEY = 'framevault_imdb_liked_v1';
const IMDB_DISLIKED_KEY = 'framevault_imdb_disliked_v1';
const IMDB_WATCHED_KEY = 'framevault_imdb_watched_v1';
const WATCHED_FILES_KEY = 'framevault_watched_files_v1';

function buildWatchedFileKey(info: {
  fileName?: string;
  title: string;
  source?: string;
  ftpPath?: string;
  imdbId?: string;
}): string {
  if (info.ftpPath) return `ftp:${info.source || 'ftp'}:${info.ftpPath}`.toLowerCase();
  if (info.fileName) return `file:${info.source || 'local'}:${info.fileName}`.toLowerCase();
  if (info.imdbId) return `imdb:${info.imdbId}`.toLowerCase();
  return `title:${info.title.toLowerCase().trim()}`;
}

function mergeWatchedFiles(
  local: Record<string, WatchedFileRecord>,
  remote: Record<string, WatchedFileRecord>,
): Record<string, WatchedFileRecord> {
  const merged: Record<string, WatchedFileRecord> = {...local};
  for (const [key, r] of Object.entries(remote)) {
    const l = merged[key];
    if (!l) {
      merged[key] = r;
    } else {
      merged[key] = {
        ...l,
        ...r,
        progressPercent: Math.max(l.progressPercent || 0, r.progressPercent || 0),
        completed: Boolean(l.completed || r.completed),
        lastWatchedAt: Math.max(l.lastWatchedAt || 0, r.lastWatchedAt || 0),
      };
    }
  }
  return merged;
}

function mergeById<T extends {id: string}>(local: T[], remote: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...local, ...remote]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function mergeImdbEntries(local: ImdbEntry[], remote: ImdbEntry[]): ImdbEntry[] {
  const seen = new Set<string>();
  const out: ImdbEntry[] = [];
  for (const item of [...local, ...remote]) {
    if (!item?.imdbId || seen.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    out.push(item);
  }
  return out;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('discover');
  const [catalog, setCatalog] = useState<MediaTitle[]>(() => {
    const loaded = readJson<MediaTitle[]>(CATALOG_KEY, INITIAL_CATALOG);
    return Array.isArray(loaded) && loaded.length > 0 ? loaded : INITIAL_CATALOG;
  });
  const [savedServers, setSavedServers] = useState<FtpServerProfile[]>(() =>
    readJson<FtpServerProfile[]>(SERVERS_KEY, []),
  );
  const [events, setEvents] = useState<WatchEvent[]>(() => readJson<WatchEvent[]>(EVENTS_KEY, []));
  const [likedIds, setLikedIds] = useState<string[]>(() => readJson<string[]>(LIKED_KEY, []));
  const [dislikedIds, setDislikedIds] = useState<string[]>(() =>
    readJson<string[]>(DISLIKED_KEY, []),
  );
  const [myListIds, setMyListIds] = useState<string[]>(() => readJson<string[]>(MY_LIST_KEY, []));
  const [imdbLikedItems, setImdbLikedItems] = useState<ImdbEntry[]>(() =>
    readJson<ImdbEntry[]>(IMDB_LIKED_KEY, []),
  );
  const [imdbDislikedItems, setImdbDislikedItems] = useState<ImdbEntry[]>(() =>
    readJson<ImdbEntry[]>(IMDB_DISLIKED_KEY, []),
  );
  const [imdbWatchedItems, setImdbWatchedItems] = useState<ImdbEntry[]>(() =>
    readJson<ImdbEntry[]>(IMDB_WATCHED_KEY, []),
  );
  const [watchedFiles, setWatchedFiles] = useState<Record<string, WatchedFileRecord>>(() =>
    readJson<Record<string, WatchedFileRecord>>(WATCHED_FILES_KEY, {}),
  );
  // Bearer session token stays strictly in React memory (never persisted to browser storage)
  const [vaultToken, setVaultToken] = useState<string | null>(null);
  const [vaultStatus, setVaultStatus] = useState<WatchVaultStatus | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const skipNextSyncRef = useRef(false);
  const [rtScores, setRtScores] = useState<Record<string, RottenTomatoesScore>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<ActiveFtpSession | null>(null);
  const [sourceFilter, setSourceFilter] = useState<'all' | FtpSourceId>('all');
  const [browseFilter, setBrowseFilter] = useState<BrowseFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTitleId, setSelectedTitleId] = useState<string | null>(null);
  const [selectedSeriesEntry, setSelectedSeriesEntry] = useState<ImdbEntry | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSearchOverlay, setShowSearchOverlay] = useState(false);
  const [searchInitialImdb, setSearchInitialImdb] = useState<ImdbEntry | null>(null);
  const [searchInitialQuery, setSearchInitialQuery] = useState('');
  const [streamingTrending, setStreamingTrending] = useState<StreamingTrendingResponse | null>(null);
  const [backendRecs, setBackendRecs] = useState<BackendRecommendationsResponse | null>(null);
  const [streamingLoading, setStreamingLoading] = useState(true);
  const [streamingError, setStreamingError] = useState<string | null>(null);
  const [streamingCountry, setStreamingCountry] = useState('US');
  const [directPlayBusyTitle, setDirectPlayBusyTitle] = useState<string | null>(null);
  const [portalSyncStatus, setPortalSyncStatus] = useState<Record<string, PortalSyncInfo>>({});
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [playerState, setPlayerState] = useState<{
    itemId?: string;
    watchKey?: string;
    fileName?: string;
    source?: string;
    ftpPath?: string;
    imdbId?: string;
    title: string;
    kind?: MediaKind;
    year?: number;
    subtitle?: string;
    url: string;
    initialSubtitleUrl?: string;
  } | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
  };

  const remote = useRemoteSocket();
  const lastHandledTvCmdRef = useRef(0);

  // Close mobile sidebar drawer on Escape
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileDrawerOpen]);

  // Auto-enter TV Receiver mode when opened with ?tv=1 on a TV browser over Wi-Fi
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tv') === '1') {
      remote.startTvMode();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle global Wi-Fi Phone Remote commands on the TV screen
  useEffect(() => {
    const incoming = remote.lastCommand;
    if (remote.role !== 'tv' || !incoming || incoming.id === lastHandledTvCmdRef.current) return;
    lastHandledTvCmdRef.current = incoming.id;
    const {command, payload} = incoming;

    if (command === 'back' && !playerState) {
      if (showSearchOverlay) setShowSearchOverlay(false);
      else if (selectedTitleId) setSelectedTitleId(null);
      return;
    }

    if (command === 'search') {
      const q = (payload.query || '').trim();
      if (q) {
        setSearchInitialImdb(null);
        setSearchInitialQuery(q);
        setShowSearchOverlay(true);
        remote.publishTvState({view: 'search', title: `Searching: ${q}`});
      }
      return;
    }

    if (command === 'cast' && payload.url) {
      setShowSearchOverlay(false);
      setSelectedTitleId(null);
      setPlayerState({
        title: payload.title || 'Cast Stream',
        kind: payload.kind,
        year: payload.year,
        subtitle: 'Cast from Phone Remote',
        url: payload.url,
        initialSubtitleUrl: payload.subtitleUrl,
      });
      showToast(`Playing "${payload.title || 'Cast Stream'}" from phone remote`);
      return;
    }

    if (command === 'nav' && payload.dir) {
      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const idx = activeEl ? focusables.indexOf(activeEl) : -1;
      if (payload.dir === 'ok') {
        if (activeEl && focusables.includes(activeEl)) {
          activeEl.click();
        } else {
          focusables[0].focus();
        }
        return;
      }
      const step = payload.dir === 'right' || payload.dir === 'down' ? 1 : -1;
      const nextIdx =
        idx === -1
          ? 0
          : (idx + step + focusables.length) % focusables.length;
      const nextEl = focusables[nextIdx];
      nextEl.focus();
      nextEl.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote.lastCommand, remote.role]);

  const loadStreamingTrending = useCallback(async (country: string, refresh = false) => {
    setStreamingLoading(true);
    setStreamingError(null);
    try {
      const qs = new URLSearchParams({country});
      if (refresh) qs.set('refresh', '1');
      const res = await fetch(`/api/streaming/trending?${qs.toString()}`, {cache: 'no-store'});
      if (!res.ok) throw new Error('Could not load live streaming charts.');
      const data = (await res.json()) as StreamingTrendingResponse;
      setStreamingTrending(data);
      const nextRt: Record<string, RottenTomatoesScore> = {};
      for (const item of [...data.netflix, ...data.disney, ...data.hulu, ...data.prime]) {
        if (item.rtScore?.found) {
          nextRt[item.imdbId] = item.rtScore;
        }
      }
      if (Object.keys(nextRt).length > 0) {
        setRtScores((prev) => ({...prev, ...nextRt}));
      }
    } catch {
      setStreamingError('Could not load live Netflix, Disney+, Hulu & Prime charts right now.');
    } finally {
      setStreamingLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStreamingTrending(streamingCountry, false);
  }, [loadStreamingTrending, streamingCountry]);

  const autoSyncFtpPortals = useCallback(async () => {
    setAutoSyncing(true);
    setPortalSyncStatus((prev) => {
      const next = {...prev};
      for (const p of BDIX_PORTALS) {
        next[p.baseUrl] = {status: 'syncing', count: prev[p.baseUrl]?.count ?? 0, message: 'Auto-syncing…'};
      }
      return next;
    });

    const imported: MediaTitle[] = [];
    await Promise.all(
      BDIX_PORTALS.map(async (portal) => {
        try {
          const res = await fetch('/api/index/fetch', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({url: portal.baseUrl}),
          });
          const data = (await res.json().catch(() => null)) as {
            hostname?: string;
            files?: Array<{
              title: string;
              year: number | null;
              quality: string | null;
              kind: MediaKind;
              url: string;
              subtitleUrl?: string;
            }>;
            error?: string;
          } | null;
          if (!res.ok || !data) {
            setPortalSyncStatus((prev) => ({
              ...prev,
              [portal.baseUrl]: {
                status: 'offline',
                count: 0,
                message: 'Auto-syncs when reachable on your ISP/BDIX network.',
              },
            }));
            return;
          }
          const files = Array.isArray(data.files) ? data.files : [];
          const portalMeta = inferPortalMeta(portal.baseUrl);
          for (const f of files.slice(0, 60)) {
            const itemMeta = inferPortalMeta(f.url || portal.baseUrl, f.kind || portalMeta.defaultKind);
            imported.push({
              id: `auto-${itemMeta.serviceId}-${encodeURIComponent(f.url).slice(-40)}`,
              title: f.title,
              kind: portal.category === 'tv-series' ? 'Series' : f.kind || itemMeta.defaultKind,
              year: f.year ?? new Date().getFullYear(),
              runtime: f.quality ? `${f.quality} stream` : 'FTP Stream',
              rating: 'NR',
              genre: itemMeta.genre,
              synopsis: `Auto-synced from ${itemMeta.sourceLabel}.`,
              serviceId: itemMeta.serviceId,
              sourcePortal: itemMeta.sourceLabel,
              directUrl: f.url,
              subtitleUrl: f.subtitleUrl,
              palette: itemMeta.palette,
            });
          }
          setPortalSyncStatus((prev) => ({
            ...prev,
            [portal.baseUrl]: {
              status: 'synced',
              count: files.length,
              updatedAt: Date.now(),
              message: `Auto-synced ${files.length} ${files.length === 1 ? 'video' : 'videos'}`,
            },
          }));
        } catch {
          setPortalSyncStatus((prev) => ({
            ...prev,
            [portal.baseUrl]: {
              status: 'offline',
              count: 0,
              message: 'Auto-syncs when reachable on your ISP/BDIX network.',
            },
          }));
        }
      }),
    );

    if (imported.length > 0) {
      setCatalog((prev) => {
        const existingUrls = new Set(prev.map((t) => t.directUrl).filter(Boolean));
        const fresh = imported.filter((t) => !t.directUrl || !existingUrls.has(t.directUrl));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
    }
    setAutoSyncing(false);
  }, []);

  // Automatically sync FTP portals right when the app opens
  useEffect(() => {
    void autoSyncFtpPortals();
  }, [autoSyncFtpPortals]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    try {
      localStorage.setItem(IMDB_LIKED_KEY, JSON.stringify(imdbLikedItems.slice(0, 80)));
    } catch {}
  }, [imdbLikedItems]);
  useEffect(() => {
    try {
      localStorage.setItem(IMDB_DISLIKED_KEY, JSON.stringify(imdbDislikedItems.slice(0, 80)));
    } catch {}
  }, [imdbDislikedItems]);
  useEffect(() => {
    try {
      localStorage.setItem(IMDB_WATCHED_KEY, JSON.stringify(imdbWatchedItems.slice(0, 80)));
    } catch {}
  }, [imdbWatchedItems]);
  useEffect(() => {
    try {
      localStorage.setItem(WATCHED_FILES_KEY, JSON.stringify(watchedFiles));
    } catch {}
  }, [watchedFiles]);

  const refreshVaultStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/history/status', {cache: 'no-store'});
      if (!res.ok) return;
      const data = (await res.json()) as WatchVaultStatus;
      setVaultStatus(data);
    } catch {}
  }, []);

  useEffect(() => {
    void refreshVaultStatus();
  }, [refreshVaultStatus]);

  const buildVaultPayload = useCallback((): WatchVaultPayload => {
    return {
      schemaVersion: 2,
      updatedAt: Date.now(),
      watchedFiles,
      catalog,
      events: events.slice(-250),
      likedIds,
      dislikedIds,
      myListIds,
      imdbLikedItems: imdbLikedItems.slice(0, 120),
      imdbDislikedItems: imdbDislikedItems.slice(0, 120),
      imdbWatchedItems: imdbWatchedItems.slice(0, 120),
    };
  }, [
    watchedFiles,
    catalog,
    events,
    likedIds,
    dislikedIds,
    myListIds,
    imdbLikedItems,
    imdbDislikedItems,
    imdbWatchedItems,
  ]);

  const mergeVaultPayload = useCallback((remote: Partial<WatchVaultPayload>) => {
    skipNextSyncRef.current = true;
    if (remote.watchedFiles && typeof remote.watchedFiles === 'object') {
      setWatchedFiles((prev) => mergeWatchedFiles(prev, remote.watchedFiles!));
    }
    if (Array.isArray(remote.catalog) && remote.catalog.length > 0) {
      setCatalog((prev) => mergeById(prev, remote.catalog!));
    }
    if (Array.isArray(remote.events) && remote.events.length > 0) {
      setEvents((prev) =>
        mergeById(prev, remote.events!)
          .sort((a, b) => a.timestamp - b.timestamp)
          .slice(-250),
      );
    }
    if (Array.isArray(remote.likedIds)) {
      setLikedIds((prev) => Array.from(new Set([...prev, ...remote.likedIds!])));
    }
    if (Array.isArray(remote.dislikedIds)) {
      setDislikedIds((prev) => Array.from(new Set([...prev, ...remote.dislikedIds!])));
    }
    if (Array.isArray(remote.myListIds)) {
      setMyListIds((prev) => Array.from(new Set([...prev, ...remote.myListIds!])));
    }
    if (Array.isArray(remote.imdbLikedItems)) {
      setImdbLikedItems((prev) => mergeImdbEntries(prev, remote.imdbLikedItems!));
    }
    if (Array.isArray(remote.imdbDislikedItems)) {
      setImdbDislikedItems((prev) => mergeImdbEntries(prev, remote.imdbDislikedItems!));
    }
    if (Array.isArray(remote.imdbWatchedItems)) {
      setImdbWatchedItems((prev) => mergeImdbEntries(prev, remote.imdbWatchedItems!));
    }
  }, []);

  const pushVaultPayload = useCallback(
    async (token: string, payload: WatchVaultPayload): Promise<boolean> => {
      try {
        const res = await fetch('/api/history', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        if (res.status === 401) {
          setVaultToken(null);
          setVaultError('Vault session expired. Unlock again to continue syncing.');
          return false;
        }
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as {error?: string} | null;
          setVaultError(err?.error || 'Could not save watch history.');
          return false;
        }
        const saved = (await res.json()) as {updatedAt: number; watchedFileCount: number};
        setLastSyncedAt(saved.updatedAt);
        setVaultStatus((prev) =>
          prev
            ? {
                ...prev,
                hasSavedHistory: true,
                updatedAt: saved.updatedAt,
                watchedFileCount: saved.watchedFileCount,
              }
            : prev,
        );
        return true;
      } catch {
        setVaultError('Could not reach the server to save watch history.');
        return false;
      }
    },
    [],
  );

  // Auto-save history to the server vault when unlocked
  useEffect(() => {
    if (!vaultToken) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void pushVaultPayload(vaultToken, buildVaultPayload());
    }, 1200);
    return () => clearTimeout(timer);
  }, [vaultToken, buildVaultPayload, pushVaultPayload]);

  const handleLoadAndMergeVault = useCallback(
    async (token: string) => {
      const res = await fetch('/api/history', {
        headers: {Authorization: `Bearer ${token}`},
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {error?: string} | null;
        throw new Error(err?.error || 'Could not load saved vault history.');
      }
      const remote = (await res.json()) as WatchVaultPayload;
      mergeVaultPayload(remote);
      if (remote.updatedAt > 0) setLastSyncedAt(remote.updatedAt);
    },
    [mergeVaultPayload],
  );

  const handleClaimVault = async (passphrase: string) => {
    setVaultBusy(true);
    setVaultError(null);
    try {
      const res = await fetch('/api/history/claim', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({passphrase}),
      });
      const data = (await res.json().catch(() => null)) as {
        token?: string;
        mode?: WatchVaultStatus['mode'];
        error?: string;
      } | null;
      if (!res.ok || !data?.token) {
        setVaultError(data?.error || 'Could not set vault passphrase.');
        return;
      }
      setVaultToken(data.token);
      setVaultStatus((prev) =>
        prev
          ? {...prev, mode: data.mode || 'claimed_passphrase'}
          : {mode: 'claimed_passphrase', hasSavedHistory: false, updatedAt: null, watchedFileCount: 0},
      );
      await pushVaultPayload(data.token, buildVaultPayload());
      showToast('Watch Vault created & syncing your history.');
    } catch {
      setVaultError('Could not connect to server to set passphrase.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleUnlockVault = async (passphrase: string) => {
    setVaultBusy(true);
    setVaultError(null);
    try {
      const res = await fetch('/api/history/unlock', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({passphrase}),
      });
      const data = (await res.json().catch(() => null)) as {
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.token) {
        setVaultError(data?.error || 'Incorrect passphrase.');
        return;
      }
      setVaultToken(data.token);
      await handleLoadAndMergeVault(data.token);
      showToast('Watch Vault unlocked & history synced.');
    } catch (error) {
      setVaultError(error instanceof Error ? error.message : 'Could not unlock Watch Vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleLockVault = () => {
    setVaultToken(null);
    setVaultError(null);
    showToast('Watch Vault locked.');
  };

  const handleSyncNow = async () => {
    if (!vaultToken) return;
    setVaultBusy(true);
    setVaultError(null);
    try {
      await handleLoadAndMergeVault(vaultToken);
      const ok = await pushVaultPayload(vaultToken, buildVaultPayload());
      if (ok) showToast('Watch Vault synced.');
    } catch (error) {
      setVaultError(error instanceof Error ? error.message : 'Sync failed.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleExportBackup = () => {
    const payload = buildVaultPayload();
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `framevault-watch-history-${dateStamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    );
    showToast('Exported watch history backup (no secrets included).');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<WatchVaultPayload>;
      if (!parsed || typeof parsed !== 'object') {
        setVaultError('Invalid backup JSON file.');
        return;
      }
      mergeVaultPayload(parsed);
      setVaultError(null);
      showToast('Backup merged into your library & watched history.');
    } catch {
      setVaultError('Could not read backup file. Make sure it is a valid Framevault JSON export.');
    }
  };

  const recordWatchedFile = useCallback(
    (info: {
      title: string;
      fileName?: string;
      source?: string;
      ftpPath?: string;
      imdbId?: string;
      progressPercent?: number;
    }): string => {
      const key = buildWatchedFileKey(info);
      const now = Date.now();
      const nextPct = Math.max(0, Math.min(100, Math.round(info.progressPercent ?? 0)));
      setWatchedFiles((prev) => {
        const existing = prev[key];
        const mergedPct = Math.max(existing?.progressPercent ?? 0, nextPct);
        return {
          ...prev,
          [key]: {
            key,
            title: info.title || existing?.title || info.fileName || 'Untitled',
            fileName: info.fileName || existing?.fileName || info.title,
            source: info.source || existing?.source || 'FTP Server',
            ftpPath: info.ftpPath ?? existing?.ftpPath,
            imdbId: info.imdbId ?? existing?.imdbId,
            progressPercent: mergedPct,
            completed: Boolean(existing?.completed) || mergedPct >= 90,
            lastWatchedAt: now,
          },
        };
      });
      return key;
    },
    [],
  );

  // Live recommendations now come exclusively from Netflix, Disney+, Hulu & Amazon Prime Video

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearchOverlay(true);
      } else if (!inField && e.key === '/') {
        e.preventDefault();
        setShowSearchOverlay(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CATALOG_KEY, JSON.stringify(catalog));
    } catch {}
  }, [catalog]);
  useEffect(() => {
    try {
      localStorage.setItem(SERVERS_KEY, JSON.stringify(savedServers));
    } catch {}
  }, [savedServers]);
  useEffect(() => {
    try {
      localStorage.setItem(EVENTS_KEY, JSON.stringify(events.slice(-250)));
    } catch {}
  }, [events]);
  useEffect(() => {
    try {
      localStorage.setItem(LIKED_KEY, JSON.stringify(likedIds));
    } catch {}
  }, [likedIds]);
  useEffect(() => {
    try {
      localStorage.setItem(DISLIKED_KEY, JSON.stringify(dislikedIds));
    } catch {}
  }, [dislikedIds]);
  useEffect(() => {
    try {
      localStorage.setItem(MY_LIST_KEY, JSON.stringify(myListIds));
    } catch {}
  }, [myListIds]);

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const dislikedSet = useMemo(() => new Set(dislikedIds), [dislikedIds]);
  const myListSet = useMemo(() => new Set(myListIds), [myListIds]);
  const savedImdbIds = useMemo(
    () => new Set(catalog.map((c) => c.imdbId).filter((id): id is string => Boolean(id))),
    [catalog],
  );
  const likedImdbIds = useMemo(
    () => new Set(imdbLikedItems.map((i) => i.imdbId)),
    [imdbLikedItems],
  );
  const dislikedImdbIds = useMemo(
    () => new Set(imdbDislikedItems.map((i) => i.imdbId)),
    [imdbDislikedItems],
  );
  const savedImdbEntries = useMemo<ImdbEntry[]>(
    () =>
      catalog
        .filter((item) => Boolean(item.imdbId))
        .map((item) => ({
          imdbId: item.imdbId!,
          title: item.title,
          kind: item.kind,
          year: item.year,
          releaseInfo: String(item.year),
          released: null,
          imdbRating: item.imdbRating ?? null,
          rtScore: rtScores[item.imdbId!] ?? null,
          runtime: item.runtime || null,
          genres: item.genre.split(',').map((g) => g.trim()).filter(Boolean),
          synopsis: item.synopsis,
          posterUrl: item.posterUrl ?? null,
          backdropUrl: item.backdropUrl ?? null,
        })),
    [catalog, rtScores],
  );

  const streamingHeroItems = useMemo(() => {
    if (!streamingTrending) return [];
    let pool: ImdbEntry[] = [];
    if (browseFilter === 'netflix') pool = streamingTrending.netflix;
    else if (browseFilter === 'disney') pool = streamingTrending.disney;
    else if (browseFilter === 'hulu') pool = streamingTrending.hulu;
    else if (browseFilter === 'prime') pool = streamingTrending.prime;
    else {
      for (let i = 0; i < 4; i++) {
        if (streamingTrending.netflix[i]) pool.push(streamingTrending.netflix[i]);
        if (streamingTrending.disney[i]) pool.push(streamingTrending.disney[i]);
        if (streamingTrending.hulu[i]) pool.push(streamingTrending.hulu[i]);
        if (streamingTrending.prime[i]) pool.push(streamingTrending.prime[i]);
      }
    }
    const seen = new Set<string>();
    return pool
      .filter((x) => {
        if (!x || !x.imdbId || dislikedImdbIds.has(x.imdbId)) return false;
        if (browseFilter === 'movies' && x.kind !== 'Movie') return false;
        if (browseFilter === 'series' && x.kind !== 'Series') return false;
        if (seen.has(x.imdbId)) return false;
        seen.add(x.imdbId);
        return Boolean(x.backdropUrl || x.posterUrl);
      })
      .slice(0, 8);
  }, [streamingTrending, browseFilter, dislikedImdbIds]);

  // Fetch personalized Home recommendations from the backend taste engine
  useEffect(() => {
    if (!streamingTrending) return;
    let cancelled = false;
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (vaultToken) headers.Authorization = `Bearer ${vaultToken}`;
    void fetch('/api/recommendations', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        country: streamingCountry,
        signals: {
          likedItems: imdbLikedItems.slice(0, 80),
          dislikedItems: imdbDislikedItems.slice(0, 80),
          savedItems: savedImdbEntries.slice(0, 80),
          watchedItems: imdbWatchedItems.slice(0, 80),
        },
      }),
    })
      .then((res) => (res.ok ? (res.json() as Promise<BackendRecommendationsResponse>) : null))
      .then((data) => {
        if (!cancelled && data) setBackendRecs(data);
      })
      .catch(() => {
        // Keep current backend recommendations quietly on network hiccup
      });
    return () => {
      cancelled = true;
    };
  }, [
    streamingTrending,
    streamingCountry,
    vaultToken,
    imdbLikedItems,
    imdbDislikedItems,
    savedImdbEntries,
    imdbWatchedItems,
  ]);

  const ranked = useMemo(
    () => rankCatalogForUser(catalog, events, likedSet, dislikedSet),
    [catalog, events, likedSet, dislikedSet],
  );
  const rankedById = useMemo(() => new Map(ranked.map((r) => [r.item.id, r])), [ranked]);

  const heroTitle = useMemo(
    () => catalog.find((item) => item.isHero) ?? ranked[0]?.item ?? catalog[0],
    [catalog, ranked],
  );
  const selectedTitle = useMemo(
    () => catalog.find((item) => item.id === selectedTitleId) ?? null,
    [catalog, selectedTitleId],
  );

  const continueWatching = useMemo(
    () =>
      catalog
        .filter(
          (item) =>
            typeof item.progressPercent === 'number' &&
            item.progressPercent > 0 &&
            item.progressPercent < 98,
        )
        .map((item) => ({item, matchScore: rankedById.get(item.id)?.matchScore ?? null})),
    [catalog, rankedById],
  );

  const dhakaflixItems = useMemo(
    () =>
      catalog
        .filter((item) => item.serviceId === 'dhakaflix')
        .map((item) => ({item, matchScore: rankedById.get(item.id)?.matchScore ?? null})),
    [catalog, rankedById],
  );

  const eboxItems = useMemo(
    () =>
      catalog
        .filter((item) => item.serviceId === 'ebox')
        .map((item) => ({item, matchScore: rankedById.get(item.id)?.matchScore ?? null})),
    [catalog, rankedById],
  );

  const myListItems = useMemo(
    () =>
      catalog
        .filter((item) => myListSet.has(item.id))
        .map((item) => ({item, matchScore: rankedById.get(item.id)?.matchScore ?? null})),
    [catalog, myListSet, rankedById],
  );

  const lastWatchedAnchor = useMemo(() => {
    const watchEv = [...events]
      .reverse()
      .find((ev) => ev.type === 'watch' || ev.type === 'like' || ev.type === 'progress');
    if (!watchEv) return null;
    return catalog.find((item) => item.id === watchEv.titleId) ?? null;
  }, [events, catalog]);

  const similarToLastWatched = useMemo(() => {
    if (!lastWatchedAnchor) return [];
    return findSimilarTitles(lastWatchedAnchor, catalog, dislikedSet, 8).map((item) => ({
      item,
      matchScore: rankedById.get(item.id)?.matchScore ?? null,
      reason: `Similar to ${lastWatchedAnchor.title}`,
    }));
  }, [lastWatchedAnchor, catalog, dislikedSet, rankedById]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ranked
      .map((r) => r.item)
      .filter((item) => {
        if (sourceFilter !== 'all' && item.serviceId !== sourceFilter) return false;
        if (
          q &&
          !item.title.toLowerCase().includes(q) &&
          !item.genre.toLowerCase().includes(q) &&
          !(item.sourcePortal || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [ranked, sourceFilter, searchQuery]);

  const recordEvent = (item: MediaTitle, type: WatchEvent['type'], value?: number) => {
    setEvents((prev) => [...prev.slice(-249), createWatchEvent(item, type, value)]);
  };

  const handleOpenTitle = (item: MediaTitle) => {
    setSelectedTitleId(item.id);
    recordEvent(item, 'inspect');
  };

  const handleToggleLike = (item: MediaTitle) => {
    setLikedIds((prev) => {
      if (prev.includes(item.id)) return prev.filter((id) => id !== item.id);
      recordEvent(item, 'like');
      return [item.id, ...prev];
    });
    setDislikedIds((prev) => prev.filter((id) => id !== item.id));
  };

  const handleToggleDislike = (item: MediaTitle) => {
    setDislikedIds((prev) => {
      if (prev.includes(item.id)) return prev.filter((id) => id !== item.id);
      recordEvent(item, 'dislike');
      return [item.id, ...prev];
    });
    setLikedIds((prev) => prev.filter((id) => id !== item.id));
  };

  const handleToggleMyList = (item: MediaTitle) => {
    setMyListIds((prev) => {
      if (prev.includes(item.id)) return prev.filter((id) => id !== item.id);
      recordEvent(item, 'list');
      return [item.id, ...prev];
    });
  };

  const handleUpdateProgress = (itemId: string | undefined, percent: number) => {
    if (playerState) {
      recordWatchedFile({
        title: playerState.title,
        fileName: playerState.fileName,
        source: playerState.source,
        ftpPath: playerState.ftpPath,
        imdbId: playerState.imdbId,
        progressPercent: percent,
      });
    }
    if (!itemId) return;
    const item = catalog.find((entry) => entry.id === itemId);
    if (!item) return;
    setCatalog((prev) =>
      prev.map((entry) => (entry.id === itemId ? {...entry, progressPercent: percent} : entry)),
    );
    recordEvent(item, 'progress', percent);
  };

  const handleUpdateTitle = (updated: MediaTitle) => {
    setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleAddTitle = (newTitle: MediaTitle) => {
    setCatalog((prev) => [newTitle, ...prev]);
    recordEvent(newTitle, 'list');
  };

  const handleDeleteTitle = (id: string) => {
    setCatalog((prev) => prev.filter((item) => item.id !== id));
    setLikedIds((prev) => prev.filter((x) => x !== id));
    setDislikedIds((prev) => prev.filter((x) => x !== id));
    setMyListIds((prev) => prev.filter((x) => x !== id));
  };

  const handleImportPortalTitles = (titles: MediaTitle[]) => {
    setCatalog((prev) => {
      const existingUrls = new Set(prev.map((t) => t.directUrl).filter(Boolean));
      const fresh = titles.filter((t) => !t.directUrl || !existingUrls.has(t.directUrl));
      return [...fresh, ...prev];
    });
  };

  const handleSaveServer = (profile: FtpServerProfile) => {
    setSavedServers((prev) => [profile, ...prev.filter((s) => s.id !== profile.id)]);
  };

  const handleDeleteServer = (id: string) => {
    setSavedServers((prev) => prev.filter((s) => s.id !== id));
  };

  const handlePlayFtpPath = (item: MediaTitle, ftpPath: string, subtitlePath?: string) => {
    recordEvent(item, 'watch');
    if (!activeSession) {
      setActiveTab('sources');
      return;
    }
    const streamUrl = `/api/ftp/stream?token=${encodeURIComponent(
      activeSession.token,
    )}&path=${encodeURIComponent(ftpPath)}`;
    const initialSubtitleUrl = subtitlePath
      ? `/api/ftp/subtitle?token=${encodeURIComponent(
          activeSession.token,
        )}&path=${encodeURIComponent(subtitlePath)}`
      : undefined;

    const fileName = ftpPath.split('/').pop() || item.title;
    const source = activeSession.host;
    const watchKey = recordWatchedFile({
      title: item.title,
      fileName,
      source,
      ftpPath,
      imdbId: item.imdbId,
      progressPercent: item.progressPercent ?? 0,
    });

    setPlayerState({
      itemId: item.id,
      watchKey,
      fileName,
      source,
      ftpPath,
      imdbId: item.imdbId,
      title: item.title,
      kind: item.kind,
      year: item.year,
      subtitle: `${activeSession.host}${ftpPath}`,
      url: streamUrl,
      initialSubtitleUrl,
    });
  };

  const handlePlayFtpFile = (file: FtpFileEntry) => {
    if (!activeSession) {
      setActiveTab('sources');
      return;
    }
    const streamUrl = `/api/ftp/stream?token=${encodeURIComponent(
      activeSession.token,
    )}&path=${encodeURIComponent(file.path)}`;
    const initialSubtitleUrl = file.subtitlePath
      ? `/api/ftp/subtitle?token=${encodeURIComponent(
          activeSession.token,
        )}&path=${encodeURIComponent(file.subtitlePath)}`
      : undefined;

    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' ').trim();
    const watchKey = recordWatchedFile({
      title: cleanName || file.name,
      fileName: file.name,
      source: activeSession.host,
      ftpPath: file.path,
    });
    setPlayerState({
      watchKey,
      fileName: file.name,
      source: activeSession.host,
      ftpPath: file.path,
      title: cleanName || file.name,
      subtitle: `${activeSession.host}${file.path}`,
      url: streamUrl,
      initialSubtitleUrl,
    });
  };

  const handleAddFtpFileToLibrary = (file: FtpFileEntry) => {
    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' ').trim();
    const newItem: MediaTitle = {
      id: `ftp-${Date.now()}`,
      title: cleanName || file.name,
      kind: 'Movie',
      year: new Date().getFullYear(),
      runtime: 'FTP Stream',
      rating: 'NR',
      genre: 'FTP Library',
      synopsis: file.subtitlePath
        ? `Stream from ${activeSession?.host || 'FTP'} with sidecar subtitle.`
        : `Stream from ${activeSession?.host || 'FTP'}. Auto-loads web subtitles on play.`,
      serviceId: 'ftp',
      ftpPath: file.path,
      subtitlePath: file.subtitlePath,
      sourcePortal: activeSession?.host,
      palette: ['#18141C', '#9F1239'],
    };
    setCatalog((prev) => [newItem, ...prev]);
    setActiveTab('discover');
    setSourceFilter('ftp');
  };

  const handleHeroWatch = () => {
    if (!heroTitle) return;
    recordEvent(heroTitle, 'watch');
    if (heroTitle.serviceId === 'ftp') {
      if (heroTitle.ftpPath && activeSession) {
        handlePlayFtpPath(heroTitle, heroTitle.ftpPath, heroTitle.subtitlePath);
      } else {
        setActiveTab('sources');
      }
      return;
    }
    if (heroTitle.directUrl) {
      const fileName = heroTitle.directUrl.split('/').pop() || heroTitle.title;
      const source = heroTitle.sourcePortal || 'FTP Server';
      const watchKey = recordWatchedFile({
        title: heroTitle.title,
        fileName,
        source,
        imdbId: heroTitle.imdbId,
        progressPercent: heroTitle.progressPercent ?? 0,
      });
      setPlayerState({
        itemId: heroTitle.id,
        watchKey,
        fileName,
        source,
        imdbId: heroTitle.imdbId,
        title: heroTitle.title,
        kind: heroTitle.kind,
        year: heroTitle.year,
        subtitle: heroTitle.sourcePortal || heroTitle.directUrl,
        url: `/api/index/stream?url=${encodeURIComponent(heroTitle.directUrl)}`,
        initialSubtitleUrl: heroTitle.subtitleUrl
          ? `/api/subtitles/vtt?url=${encodeURIComponent(heroTitle.subtitleUrl)}`
          : undefined,
      });
      return;
    }
    setSearchInitialImdb(null);
    setSearchInitialQuery(heroTitle.title);
    setShowSearchOverlay(true);
  };

  const handleDirectPlayStreamingEntry = async (entry: ImdbEntry) => {
    // 1. Check local FTP library first for instant playback
    const normTitle = entry.title.toLowerCase().trim();
    const localMatch = catalog.find(
      (item) =>
        (item.imdbId && item.imdbId === entry.imdbId) ||
        item.title.toLowerCase().trim() === normTitle,
    );
    if (localMatch) {
      if (localMatch.serviceId === 'ftp' && localMatch.ftpPath && activeSession) {
        setImdbWatchedItems((prev) => [entry, ...prev.filter((i) => i.imdbId !== entry.imdbId)]);
        handlePlayFtpPath(localMatch, localMatch.ftpPath, localMatch.subtitlePath);
        return;
      }
      if (localMatch.directUrl) {
        setImdbWatchedItems((prev) => [entry, ...prev.filter((i) => i.imdbId !== entry.imdbId)]);
        const fileName = decodeURIComponent(localMatch.directUrl.split('/').pop() || localMatch.title);
        const source = localMatch.sourcePortal || 'FTP Server';
        const watchKey = recordWatchedFile({
          title: localMatch.title,
          fileName,
          source,
          imdbId: entry.imdbId,
          progressPercent: localMatch.progressPercent ?? 0,
        });
        recordEvent(localMatch, 'watch');
        setPlayerState({
          itemId: localMatch.id,
          watchKey,
          fileName,
          source,
          imdbId: entry.imdbId,
          title: localMatch.title,
          kind: localMatch.kind,
          year: localMatch.year,
          subtitle: source,
          url: `/api/index/stream?url=${encodeURIComponent(localMatch.directUrl)}`,
          initialSubtitleUrl: localMatch.subtitleUrl
            ? `/api/subtitles/vtt?url=${encodeURIComponent(localMatch.subtitleUrl)}`
            : undefined,
        });
        showToast(`Playing ${localMatch.title} from ${source}`);
        return;
      }
    }

    // 2. Otherwise search FTP servers directly & open the best match straight in the player
    setDirectPlayBusyTitle(entry.title);
    showToast(`Finding "${entry.title}" on your FTP servers…`);
    try {
      const res = await fetch('/api/ftp/search', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          query: entry.title,
          year: entry.year,
          ftpToken: activeSession?.token,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          bestMatch?: {
            title: string;
            kind?: MediaKind;
            year?: number | null;
            quality?: string | null;
            source: string;
            sourceType?: string;
            url?: string;
            ftpPath?: string;
            streamUrl?: string;
            subtitleUrl?: string;
            subtitlePath?: string;
          } | null;
          results?: Array<{
            title: string;
            kind?: MediaKind;
            year?: number | null;
            quality?: string | null;
            source: string;
            sourceType?: string;
            url?: string;
            ftpPath?: string;
            streamUrl?: string;
            subtitleUrl?: string;
            subtitlePath?: string;
          }>;
        };
        const hit = data.bestMatch ?? data.results?.[0] ?? null;
        if (hit && (hit.streamUrl || hit.url || (hit.sourceType === 'raw-ftp' && hit.ftpPath && activeSession))) {
          setImdbWatchedItems((prev) => [entry, ...prev.filter((i) => i.imdbId !== entry.imdbId)]);
          recordEvent(ensureImdbInCatalog(entry), 'watch');
          const fileName = hit.ftpPath
            ? hit.ftpPath.split('/').pop() || hit.title
            : hit.url
              ? decodeURIComponent(hit.url.split('/').pop() || hit.title)
              : hit.title;
          const watchKey = recordWatchedFile({
            title: entry.title,
            fileName,
            source: hit.source,
            ftpPath: hit.ftpPath,
            imdbId: entry.imdbId,
          });
          const streamUrl =
            hit.sourceType === 'raw-ftp' && hit.ftpPath && activeSession
              ? hit.streamUrl ||
                `/api/ftp/stream?token=${encodeURIComponent(activeSession.token)}&path=${encodeURIComponent(hit.ftpPath)}`
              : hit.streamUrl || `/api/index/stream?url=${encodeURIComponent(hit.url!)}`;
          const initialSubtitleUrl =
            hit.sourceType === 'raw-ftp' && hit.subtitlePath && activeSession
              ? `/api/ftp/subtitle?token=${encodeURIComponent(activeSession.token)}&path=${encodeURIComponent(hit.subtitlePath)}`
              : hit.subtitleUrl
                ? `/api/subtitles/vtt?url=${encodeURIComponent(hit.subtitleUrl)}`
                : undefined;

          setPlayerState({
            watchKey,
            fileName,
            source: hit.source,
            ftpPath: hit.ftpPath,
            imdbId: entry.imdbId,
            title: entry.title,
            kind: entry.kind,
            year: entry.year ?? undefined,
            subtitle: `${hit.source}${hit.quality ? ` · ${hit.quality}` : ''}`,
            url: streamUrl,
            initialSubtitleUrl,
          });
          showToast(`Playing ${entry.title} from ${hit.source}`);
          return;
        }
      }
    } catch {
      // Fall through to search overlay on error so user sees server status
    } finally {
      setDirectPlayBusyTitle(null);
    }

    // 3. Fallback: open search overlay pre-filled so the user can see FTP status / connect a server
    setSearchInitialQuery(entry.title);
    setSearchInitialImdb(entry);
    setShowSearchOverlay(true);
    showToast(`No instant stream found for "${entry.title}" — check FTP status.`);
  };

  const handleOpenImdbSearch = (entry: ImdbEntry) => {
    if (entry.kind === 'Series') {
      setSelectedSeriesEntry(entry);
      return;
    }
    void handleDirectPlayStreamingEntry(entry);
  };

  const ensureImdbInCatalog = (entry: ImdbEntry): MediaTitle => {
    const existing = catalog.find((item) => item.imdbId === entry.imdbId);
    if (existing) return existing;
    return {
      id: `imdb-${entry.imdbId}`,
      imdbId: entry.imdbId,
      imdbRating: entry.imdbRating,
      title: entry.title,
      kind: entry.kind,
      year: entry.year ?? new Date().getFullYear(),
      runtime: entry.runtime || 'FTP Stream',
      rating: typeof entry.imdbRating === 'number' ? `IMDb ${entry.imdbRating.toFixed(1)}` : 'NR',
      genre: entry.genres.slice(0, 2).join(', ') || entry.kind,
      synopsis: entry.synopsis || `Saved from discovery listings.`,
      serviceId: 'dhakaflix',
      sourcePortal: 'Auto FTP',
      posterUrl: entry.posterUrl ?? undefined,
      backdropUrl: entry.backdropUrl ?? undefined,
      palette: ['#18141C', '#9F1239'],
    };
  };

  const handleLikeImdb = (entry: ImdbEntry) => {
    const alreadyLiked = imdbLikedItems.some((i) => i.imdbId === entry.imdbId);
    if (alreadyLiked) {
      setImdbLikedItems((prev) => prev.filter((i) => i.imdbId !== entry.imdbId));
      return;
    }
    setImdbLikedItems((prev) => [entry, ...prev.filter((i) => i.imdbId !== entry.imdbId)]);
    setImdbDislikedItems((prev) => prev.filter((i) => i.imdbId !== entry.imdbId));
    const mediaItem = ensureImdbInCatalog(entry);
    recordEvent(mediaItem, 'like');
    showToast(`Liked ${entry.title} — Home recommendations updated.`);
  };

  const handleDislikeImdb = (entry: ImdbEntry) => {
    const alreadyDisliked = imdbDislikedItems.some((i) => i.imdbId === entry.imdbId);
    if (alreadyDisliked) {
      setImdbDislikedItems((prev) => prev.filter((i) => i.imdbId !== entry.imdbId));
      return;
    }
    setImdbDislikedItems((prev) => [entry, ...prev.filter((i) => i.imdbId !== entry.imdbId)]);
    setImdbLikedItems((prev) => prev.filter((i) => i.imdbId !== entry.imdbId));
    const mediaItem = ensureImdbInCatalog(entry);
    recordEvent(mediaItem, 'dislike');
    showToast(`Hidden ${entry.title} — learning to show fewer like this.`);
  };

  const handleSaveImdbToList = (entry: ImdbEntry) => {
    const existing = catalog.find((item) => item.imdbId === entry.imdbId);
    if (existing) {
      handleToggleMyList(existing);
      showToast(
        myListSet.has(existing.id)
          ? `Removed ${entry.title} from My List.`
          : `Saved ${entry.title} to your library.`,
      );
      return;
    }
    const newItem = ensureImdbInCatalog(entry);
    setCatalog((prev) => [newItem, ...prev]);
    setMyListIds((prev) => (prev.includes(newItem.id) ? prev : [newItem.id, ...prev]));
    recordEvent(newItem, 'list');
    showToast(`Saved ${entry.title} to your library.`);
  };

  const imdbCardProps = {
    likedIds: likedImdbIds,
    dislikedIds: dislikedImdbIds,
    savedIds: savedImdbIds,
    rtScores,
    onLike: handleLikeImdb,
    onDislike: handleDislikeImdb,
    onSave: handleSaveImdbToList,
    onSelect: handleOpenImdbSearch,
  };

  const spotlightData = useMemo((): {heading: string; items: SpotlightItem[]} => {
    const parseRuntimeMins = (rt: string | null | undefined): number | null => {
      if (!rt) return null;
      const h = rt.match(/(\d+)\s*h/i);
      const m = rt.match(/(\d+)\s*m/i);
      if (h || m) return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
      const num = rt.match(/(\d+)/);
      return num ? Number(num[1]) : null;
    };

    const inProgressSpotlight: SpotlightItem[] = continueWatching
      .filter(({item}) => {
        if (browseFilter === 'movies') return item.kind === 'Movie';
        if (browseFilter === 'series') return item.kind === 'Series';
        return true;
      })
      .map(({item}) => {
        const pct = Math.round(item.progressPercent ?? 0);
        const totalMins = parseRuntimeMins(item.runtime);
        const leftLabel =
          totalMins && pct > 0 && pct < 100
            ? `${Math.max(1, Math.round(totalMins * ((100 - pct) / 100)))}m left`
            : `${pct}% watched`;
        const src = getSourceById(item.serviceId);
        return {
          id: `cw-${item.id}`,
          title: item.title,
          kindLabel: item.kind,
          accentLabel: item.kind === 'Series' ? 'SERIES' : 'MOVIE',
          metaLine: `${src.shortName} · ${item.year} · ${item.genre}`,
          remainingLabel: leftLabel,
          progressPercent: pct,
          posterUrl: item.posterUrl,
          backdropUrl: item.backdropUrl,
          palette: item.palette,
          onPlay: () => {
            if (item.serviceId === 'ftp' && item.ftpPath && activeSession) {
              handlePlayFtpPath(item, item.ftpPath, item.subtitlePath);
            } else if (item.directUrl) {
              const fileName = decodeURIComponent(item.directUrl.split('/').pop() || item.title);
              const watchKey = recordWatchedFile({
                title: item.title,
                fileName,
                source: item.sourcePortal || src.shortName,
                imdbId: item.imdbId,
                progressPercent: pct,
              });
              setPlayerState({
                itemId: item.id,
                watchKey,
                fileName,
                source: item.sourcePortal || src.shortName,
                imdbId: item.imdbId,
                title: item.title,
                kind: item.kind,
                year: item.year,
                subtitle: item.sourcePortal || src.name,
                url: `/api/index/stream?url=${encodeURIComponent(item.directUrl)}`,
                initialSubtitleUrl: item.subtitleUrl
                  ? `/api/subtitles/vtt?url=${encodeURIComponent(item.subtitleUrl)}`
                  : undefined,
              });
            } else {
              handleOpenTitle(item);
            }
          },
        };
      });

    const streamCandidates: Array<{entry: ImdbEntry; platform: string}> = [];
    if (streamingTrending) {
      const addPlatform = (list: ImdbEntry[], platform: string) => {
        for (const entry of list) {
          if (dislikedImdbIds.has(entry.imdbId)) continue;
          if (browseFilter === 'movies' && entry.kind !== 'Movie') continue;
          if (browseFilter === 'series' && entry.kind !== 'Series') continue;
          streamCandidates.push({entry, platform});
        }
      };
      if (browseFilter === 'netflix') addPlatform(streamingTrending.netflix, 'Netflix');
      else if (browseFilter === 'disney') addPlatform(streamingTrending.disney, 'Disney+');
      else if (browseFilter === 'hulu') addPlatform(streamingTrending.hulu, 'Hulu');
      else if (browseFilter === 'prime') addPlatform(streamingTrending.prime, 'Prime Video');
      else {
        for (let i = 0; i < 6; i++) {
          if (streamingTrending.netflix[i]) streamCandidates.push({entry: streamingTrending.netflix[i], platform: 'Netflix'});
          if (streamingTrending.disney[i]) streamCandidates.push({entry: streamingTrending.disney[i], platform: 'Disney+'});
          if (streamingTrending.hulu[i]) streamCandidates.push({entry: streamingTrending.hulu[i], platform: 'Hulu'});
          if (streamingTrending.prime[i]) streamCandidates.push({entry: streamingTrending.prime[i], platform: 'Prime Video'});
        }
      }
    }

    const seenIds = new Set<string>(
      continueWatching.map(({item}) => item.imdbId || item.title.toLowerCase()),
    );
    const trendingSpotlight: SpotlightItem[] = [];
    for (const {entry, platform} of streamCandidates) {
      if (browseFilter === 'movies' && entry.kind !== 'Movie') continue;
      if (browseFilter === 'series' && entry.kind !== 'Series') continue;
      if (dislikedImdbIds.has(entry.imdbId)) continue;
      if (seenIds.has(entry.imdbId) || seenIds.has(entry.title.toLowerCase())) continue;
      seenIds.add(entry.imdbId);
      seenIds.add(entry.title.toLowerCase());
      const wf = watchedFiles[`imdb:${entry.imdbId}`.toLowerCase()];
      const pct = wf && wf.progressPercent > 0 && wf.progressPercent < 98 ? wf.progressPercent : undefined;
      trendingSpotlight.push({
        id: `sp-${entry.imdbId}`,
        title: entry.title,
        kindLabel: entry.kind,
        accentLabel: `${platform} · ${entry.kind === 'Series' ? 'SERIES' : 'MOVIE'}`,
        metaLine: [entry.year, entry.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · ') || platform,
        remainingLabel: pct ? `${Math.round(pct)}% watched` : entry.runtime || 'Play directly from FTP',
        progressPercent: pct,
        posterUrl: entry.posterUrl,
        backdropUrl: entry.backdropUrl,
        imdbEntry: entry,
        onPlay: () =>
          entry.kind === 'Series'
            ? setSelectedSeriesEntry(entry)
            : void handleDirectPlayStreamingEntry(entry),
      });
      if (trendingSpotlight.length >= 10) break;
    }

    const hasContinue = inProgressSpotlight.length > 0;
    const heading =
      browseFilter === 'movies'
        ? hasContinue
          ? 'Continue Watching Movies'
          : 'Trending Movies'
        : browseFilter === 'series'
          ? hasContinue
            ? 'Continue Watching Shows'
            : 'Trending Shows'
          : hasContinue
            ? 'Continue Watching'
            : 'Continue Watching';

    return {
      heading,
      items: [...inProgressSpotlight, ...trendingSpotlight].slice(0, 12),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueWatching, streamingTrending, browseFilter, dislikedImdbIds, watchedFiles, activeSession]);

  const likedRowItems = useMemo(
    () => imdbLikedItems.filter((i) => !dislikedImdbIds.has(i.imdbId)),
    [imdbLikedItems, dislikedImdbIds],
  );

  const handleVoiceAction = useCallback(
    (raw: string, action: ParsedVoiceAction) => {
      const isPhoneRemote = remote.role === 'phone' && remote.tvConnected;

      if (action.type === 'dpad') {
        if (isPhoneRemote) {
          remote.sendCommand('nav', {dir: action.dir});
          showToast(`Sent "${action.dir}" to TV`);
          return;
        }
        const focusables = Array.from(
          document.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const idx = focusables.indexOf(document.activeElement as HTMLElement);
        if (action.dir === 'ok') {
          if (idx >= 0) focusables[idx].click();
          else focusables[0].focus();
          return;
        }
        const step = action.dir === 'right' || action.dir === 'down' ? 1 : -1;
        focusables[(idx + step + focusables.length) % focusables.length].focus();
        return;
      }

      if (action.type === 'media') {
        if (isPhoneRemote) {
          if (action.command === 'forward') remote.sendCommand('seek', {delta: 15});
          else if (action.command === 'rewind') remote.sendCommand('seek', {delta: -15});
          else if (action.command === 'vol_up') remote.sendCommand('volume', {value: Math.min(1, (remote.tvState?.volume ?? 0.8) + 0.1)});
          else if (action.command === 'vol_down') remote.sendCommand('volume', {value: Math.max(0, (remote.tvState?.volume ?? 0.8) - 0.1)});
          else if (action.command === 'unmute') remote.sendCommand('mute');
          else remote.sendCommand(action.command);
          showToast(`Sent "${action.command}" to TV`);
          return;
        }
        const videoEl = document.querySelector('video');
        if (action.command === 'back') {
          if (playerState) setPlayerState(null);
          else if (showSearchOverlay) setShowSearchOverlay(false);
          else if (selectedTitleId) setSelectedTitleId(null);
          return;
        }
        if (!videoEl) {
          showToast(`Heard "${raw}" — open a video first for playback controls.`);
          return;
        }
        if (action.command === 'play') void videoEl.play();
        else if (action.command === 'pause') videoEl.pause();
        else if (action.command === 'toggle') {
          if (videoEl.paused) void videoEl.play();
          else videoEl.pause();
        } else if (action.command === 'mute') videoEl.muted = true;
        else if (action.command === 'unmute') videoEl.muted = false;
        else if (action.command === 'forward') videoEl.currentTime = Math.max(0, videoEl.currentTime + 15);
        else if (action.command === 'rewind') videoEl.currentTime = Math.max(0, videoEl.currentTime - 15);
        else if (action.command === 'vol_up') videoEl.volume = Math.min(1, videoEl.volume + 0.15);
        else if (action.command === 'vol_down') videoEl.volume = Math.max(0, videoEl.volume - 0.15);
        else if (action.command === 'fullscreen') {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void videoEl.requestFullscreen?.();
        }
        showToast(`Voice: ${action.command.replace('_', ' ')}`);
        return;
      }

      if (action.type === 'nav_tab') {
        setActiveTab(action.tab);
        showToast(`Opened ${action.tab}`);
        return;
      }

      if (action.type === 'filter') {
        setActiveTab('discover');
        setBrowseFilter(action.filter);
        showToast(`Showing ${action.filter === 'all' ? 'Home' : action.filter}`);
        return;
      }

      if (action.type === 'play_query' || action.type === 'search') {
        if (isPhoneRemote) {
          remote.sendCommand('search', {query: action.query});
          showToast(`Searching "${action.query}" on TV`);
          return;
        }
        if (action.type === 'play_query' && streamingTrending) {
          const pool = [
            ...streamingTrending.netflix,
            ...streamingTrending.disney,
            ...streamingTrending.hulu,
            ...streamingTrending.prime,
          ];
          const q = action.query.toLowerCase();
          const match = pool.find((entry) => entry.title.toLowerCase().includes(q));
          if (match) {
            void handleDirectPlayStreamingEntry(match);
            return;
          }
        }
        setSearchInitialImdb(null);
        setSearchInitialQuery(action.query);
        setShowSearchOverlay(true);
        showToast(`Voice search: "${action.query}"`);
      }
    },
    [
      handleDirectPlayStreamingEntry,
      playerState,
      remote,
      selectedTitleId,
      showSearchOverlay,
      showToast,
      streamingTrending,
    ],
  );

  const voice = useVoiceControl(handleVoiceAction);

  useEffect(() => {
    if (voice.error) showToast(voice.error);
  }, [voice.error, showToast]);

  const isTopHome = activeTab === 'discover' && browseFilter !== 'movies' && browseFilter !== 'series';
  const isTopShows = activeTab === 'discover' && browseFilter === 'series';
  const isTopMovies = activeTab === 'discover' && browseFilter === 'movies';

  const closeDrawer = () => setMobileDrawerOpen(false);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-3 py-5">
      <div className="space-y-7">
        {/* Profile Avatar + Brand Mark */}
        <button
          type="button"
          onClick={() => {
            setActiveTab('discover');
            setBrowseFilter('all');
            closeDrawer();
          }}
          className="flex w-full items-center gap-3 rounded-lg px-2 py-1 text-left transition-opacity hover:opacity-90 cursor-pointer"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] bg-[#E50914] shadow-sm">
            <svg viewBox="0 0 36 36" className="h-6 w-6 text-white" aria-hidden="true">
              <circle cx="12" cy="14" r="2.2" fill="currentColor" />
              <circle cx="24" cy="14" r="2.2" fill="currentColor" />
              <path
                d="M11.5 22.5C13.8 25.5 22.2 25.5 24.5 22.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className="font-display text-base font-bold tracking-tight text-white">
            Framevault
          </span>
        </button>

        {/* Primary Navigation */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setSearchInitialImdb(null);
              setSearchInitialQuery('');
              setShowSearchOverlay(true);
              closeDrawer();
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/8 hover:text-white cursor-pointer"
          >
            <Search className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>Search FTP</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('discover');
              setBrowseFilter('all');
              closeDrawer();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
              activeTab === 'discover' && browseFilter === 'all'
                ? 'bg-white/12 text-white font-semibold'
                : 'text-zinc-300 hover:bg-white/8 hover:text-white'
            }`}
          >
            <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Home</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('discover');
              setBrowseFilter('series');
              closeDrawer();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
              activeTab === 'discover' && browseFilter === 'series'
                ? 'bg-white/12 text-white font-semibold'
                : 'text-zinc-300 hover:bg-white/8 hover:text-white'
            }`}
          >
            <Tv className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Shows</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('discover');
              setBrowseFilter('movies');
              closeDrawer();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
              activeTab === 'discover' && browseFilter === 'movies'
                ? 'bg-white/12 text-white font-semibold'
                : 'text-zinc-300 hover:bg-white/8 hover:text-white'
            }`}
          >
            <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Movies</span>
          </button>
        </div>

        {/* Live Channels & Library */}
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-medium text-zinc-500">Channels</p>
          {(
            [
              {id: 'netflix', label: 'Netflix'},
              {id: 'disney', label: 'Disney+'},
              {id: 'hulu', label: 'Hulu'},
              {id: 'prime', label: 'Prime Video'},
              {id: 'library', label: 'FTP Library'},
            ] as Array<{id: BrowseFilter; label: string}>
          ).map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => {
                setActiveTab('discover');
                setBrowseFilter(ch.id);
                closeDrawer();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer ${
                activeTab === 'discover' && browseFilter === ch.id
                  ? 'bg-white/12 font-semibold text-white'
                  : 'text-zinc-400 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span>{ch.label}</span>
              {ch.id === 'library' && (
                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                  {catalog.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* System Tools */}
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-medium text-zinc-500">Tools</p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('sources');
              closeDrawer();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer ${
              activeTab === 'sources'
                ? 'bg-white/12 font-semibold text-white'
                : 'text-zinc-400 hover:bg-white/8 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3">
              <HardDrive className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>FTP Servers</span>
            </span>
            {activeSession && <span className="h-2 w-2 rounded-full bg-emerald-400" aria-label="Connected" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('remote');
              closeDrawer();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer ${
              activeTab === 'remote'
                ? 'bg-white/12 font-semibold text-white'
                : 'text-zinc-400 hover:bg-white/8 hover:text-white'
            }`}
          >
            <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Phone Remote</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('exports');
              closeDrawer();
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer ${
              activeTab === 'exports'
                ? 'bg-white/12 font-semibold text-white'
                : 'text-zinc-400 hover:bg-white/8 hover:text-white'
            }`}
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Exports &amp; Vault</span>
          </button>
        </div>
      </div>

      {/* Bottom Controls: Region & Live Refresh */}
      <div className="space-y-2 border-t border-white/10 pt-4">
        <div className="flex items-center justify-between gap-2 px-3">
          <span className="text-xs text-zinc-500">Region</span>
          <select
            value={streamingCountry}
            onChange={(e) => setStreamingCountry(e.target.value)}
            aria-label="Streaming chart region"
            className="rounded-md border border-white/12 bg-black px-2 py-1 text-xs font-medium text-white focus:border-[#E50914] focus:outline-none cursor-pointer"
          >
            <option value="US">US</option>
            <option value="BD">BD</option>
            <option value="IN">IN</option>
            <option value="GB">UK</option>
            <option value="CA">CA</option>
          </select>
        </div>
        <button
          type="button"
          disabled={streamingLoading}
          onClick={() => {
            void loadStreamingTrending(streamingCountry, true);
            showToast('Refreshing live Netflix, Disney+, Hulu & Prime charts…');
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-zinc-400 transition-colors hover:bg-white/8 hover:text-white disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 shrink-0 ${streamingLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Charts</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-black text-[#F5F5F7]">
      {/* Persistent sleek Left-Side Menu (Desktop) */}
      <aside
        aria-label="Sidebar navigation"
        className="sticky top-0 hidden h-screen w-[220px] shrink-0 overflow-y-auto border-r border-white/8 bg-[#050507] lg:block"
      >
        {sidebarContent}
      </aside>

      {/* Mobile / Tablet Slide-Out Left Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={closeDrawer}
            className="absolute inset-0 bg-black/75 backdrop-blur-xs"
          />
          <aside className="relative z-10 flex h-full w-[250px] flex-col border-r border-white/10 bg-[#08080A] shadow-2xl">
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close menu"
              className="absolute top-4 right-3 flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="min-w-0 flex-1">
        {/* Mobile-Only Warm Obsidian Header (Cinevia-inspired) */}
        <header className="sticky top-0 z-40 flex h-[60px] items-center justify-between bg-[#0E0A08]/92 px-4 backdrop-blur-md md:hidden">
          <button
            type="button"
            onClick={() => {
              setActiveTab('discover');
              setBrowseFilter('all');
            }}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#FB923C] to-[#EA580C] shadow-[0_0_16px_rgba(249,115,22,0.45)]">
              <svg viewBox="0 0 28 36" className="h-4.5 w-4 text-white" aria-hidden="true">
                <path d="M5 3h19v5.5H11.5v7.5h10v5.5h-10V33H5V3z" fill="currentColor" />
              </svg>
            </span>
            <span className="font-display text-[19px] font-bold tracking-tight text-white">
              Framevault
            </span>
          </button>

          <div className="flex items-center gap-2">
            {voice.supported && (
              <button
                type="button"
                onClick={voice.start}
                aria-label={voice.listening ? 'Stop voice control' : 'Start voice control'}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  voice.listening
                    ? 'bg-[#F97316] text-white shadow-[0_0_16px_rgba(249,115,22,0.6)]'
                    : 'bg-white/8 text-zinc-200 hover:bg-white/15'
                }`}
              >
                {voice.listening ? (
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Mic className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open menu"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15 transition-colors hover:bg-white/18 cursor-pointer"
            >
              <Menu className="h-4.5 w-4.5 text-white" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Desktop Web Header (unchanged — Search, Home, Shows, Movies; no Games, no My Netflix) */}
        <header className="sticky top-0 z-40 hidden bg-gradient-to-b from-black via-black/92 to-transparent md:block">
          <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-7 lg:px-10">
            <div className="flex shrink-0 items-center gap-2 lg:w-10">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open left menu"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-200 transition-colors hover:bg-white/10 hover:text-white lg:hidden cursor-pointer"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <nav className="flex items-center gap-1.5 sm:gap-4" aria-label="Primary navigation">
              <button
                type="button"
                onClick={() => {
                  setSearchInitialImdb(null);
                  setSearchInitialQuery('');
                  setShowSearchOverlay(true);
                }}
                aria-label="Search movies and series on FTP servers"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
              >
                <Search className="h-5 w-5" aria-hidden="true" />
              </button>

              {voice.supported && (
                <button
                  type="button"
                  onClick={voice.start}
                  aria-label={voice.listening ? 'Stop voice control' : 'Start voice control'}
                  title={voice.listening ? 'Listening… click to stop' : 'Voice control'}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-white cursor-pointer ${
                    voice.listening
                      ? 'bg-[#E50914] text-white'
                      : 'text-white/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {voice.listening ? (
                    <MicOff className="h-4.5 w-4.5" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4.5 w-4.5" aria-hidden="true" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab('discover');
                  setBrowseFilter('all');
                }}
                className={`shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-[15px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                  isTopHome
                    ? 'bg-[#26262A] text-white font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                Home
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('discover');
                  setBrowseFilter('series');
                }}
                className={`shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-[15px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                  isTopShows
                    ? 'bg-[#26262A] text-white font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                Shows
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('discover');
                  setBrowseFilter('movies');
                }}
                className={`shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-[15px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                  isTopMovies
                    ? 'bg-[#26262A] text-white font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                Movies
              </button>
            </nav>

            <button
              type="button"
              onClick={() => {
                setActiveTab('discover');
                setBrowseFilter('all');
              }}
              aria-label="Framevault Home"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
            >
              <svg viewBox="0 0 28 36" className="h-7 w-6 text-[#E50914]" aria-hidden="true">
                <path d="M4 2h20v6H11v8h11v6H11v12H4V2z" fill="currentColor" />
              </svg>
            </button>
          </div>
        </header>

        <main className="pb-28 md:pb-16">
        {activeTab === 'discover' && (
          <>
            {directPlayBusyTitle && (
              <div className="mx-auto max-w-[1440px] px-4 pt-2 sm:px-7 lg:px-10">
                <p className="rounded-xl border border-white/12 bg-[#121215] px-4 py-3 text-sm text-zinc-200">
                  Searching your FTP servers to open{' '}
                  <span className="font-semibold text-white">{directPlayBusyTitle}</span> directly in
                  the player…
                </p>
              </div>
            )}

            {streamingError && browseFilter !== 'library' && (
              <div className="mx-auto max-w-[1440px] px-4 pt-2 sm:px-7 lg:px-10">
                <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                  {streamingError} Showing your saved FTP library below.
                </p>
              </div>
            )}

            {/* Mobile-Only Cinevia-Inspired Home */}
            <div className="md:hidden">
              <MobileHome
                browseFilter={browseFilter}
                onChangeFilter={setBrowseFilter}
                netflix={streamingTrending?.netflix ?? []}
                disney={streamingTrending?.disney ?? []}
                hulu={streamingTrending?.hulu ?? []}
                prime={streamingTrending?.prime ?? []}
                pickedForYou={backendRecs?.pickedForYou ?? []}
                becauseYouLiked={backendRecs?.becauseYouLiked ?? null}
                likedRowItems={likedRowItems}
                continueWatching={continueWatching.map((c) => c.item)}
                catalog={catalog}
                likedIds={likedImdbIds}
                dislikedIds={dislikedImdbIds}
                savedIds={savedImdbIds}
                rtScores={rtScores}
                loading={streamingLoading}
                onPlayStreaming={handleDirectPlayStreamingEntry}
                onOpenCatalogItem={(item) => setSelectedTitleId(item.id)}
                onLike={handleLikeImdb}
                onDislike={handleDislikeImdb}
                onSave={handleSaveImdbToList}
              />
            </div>

            {/* Desktop Web Home (Unchanged) */}
            <div className="mx-auto hidden max-w-[1440px] space-y-10 px-4 pt-2 sm:px-7 md:block lg:px-10">
            {/* Rounded Cinematic Hero Banner with Live IMDb Description */}
            {browseFilter !== 'library' && streamingHeroItems.length > 0 && (
              <FeaturedHeroCard
                items={streamingHeroItems}
                likedIds={likedImdbIds}
                dislikedIds={dislikedImdbIds}
                savedIds={savedImdbIds}
                rtScores={rtScores}
                onWatchNow={handleDirectPlayStreamingEntry}
                onOpenSeries={setSelectedSeriesEntry}
                onLike={handleLikeImdb}
                onDislike={handleDislikeImdb}
                onSave={handleSaveImdbToList}
              />
            )}

            {/* Signature Expandable Spotlight Row matching reference screenshot */}
            {browseFilter !== 'library' && (
              spotlightData.items.length > 0 ? (
                <SpotlightShelf
                  heading={spotlightData.heading}
                  items={spotlightData.items}
                  {...imdbCardProps}
                />
              ) : streamingLoading ? (
                <section className="space-y-4">
                  <div className="h-7 w-52 animate-pulse rounded bg-zinc-900" />
                  <div className="flex gap-3.5 overflow-hidden">
                    <div className="h-[310px] w-[540px] shrink-0 animate-pulse rounded-[10px] bg-zinc-900 ring-2 ring-white/20" />
                    <div className="h-[310px] w-[205px] shrink-0 animate-pulse rounded-[10px] bg-zinc-900/80" />
                    <div className="h-[310px] w-[205px] shrink-0 animate-pulse rounded-[10px] bg-zinc-900/70" />
                    <div className="h-[310px] w-[205px] shrink-0 animate-pulse rounded-[10px] bg-zinc-900/60" />
                  </div>
                </section>
              ) : null
            )}

            {/* Quiet peeking liked row matching the bottom edge of the reference screenshot */}
            {browseFilter === 'all' && likedRowItems.length > 0 && (
              <ImdbCarousel
                heading="TV Shows & Movies You've Liked"
                items={likedRowItems}
                {...imdbCardProps}
              />
            )}

            <div className="space-y-12 pb-6">
              {/* All Streaming Recommendations: Netflix, Disney+, Hulu & Amazon Prime Video */}
              {streamingTrending && browseFilter === 'all' && (
                <>
                  {backendRecs && backendRecs.signalCount > 0 && backendRecs.pickedForYou.length > 0 && (
                    <ImdbCarousel
                      heading="Picked For You"
                      subtitle="Updated automatically from your likes, dislikes & watch history"
                      items={backendRecs.pickedForYou}
                      {...imdbCardProps}
                    />
                  )}
                  {backendRecs?.becauseYouLiked && backendRecs.becauseYouLiked.items.length > 0 && (
                    <ImdbCarousel
                      heading={`Because You Liked ${backendRecs.becauseYouLiked.anchorTitle}`}
                      subtitle="Matched by genre, format, and era"
                      items={backendRecs.becauseYouLiked.items}
                      {...imdbCardProps}
                    />
                  )}
                  {streamingTrending.netflix.length > 0 && (
                    <ImdbCarousel
                      heading="Trending on Netflix"
                      subtitle={`Real-time ${streamingTrending.country} chart · click any title to play directly from FTP`}
                      items={streamingTrending.netflix
                        .filter((i) => !dislikedImdbIds.has(i.imdbId))
                        .slice(0, 10)}
                      showRank
                      {...imdbCardProps}
                    />
                  )}
                  {streamingTrending.disney.length > 0 && (
                    <ImdbCarousel
                      heading="Trending on Disney+"
                      subtitle={`Real-time ${streamingTrending.country} chart · click any title to play directly from FTP`}
                      items={streamingTrending.disney
                        .filter((i) => !dislikedImdbIds.has(i.imdbId))
                        .slice(0, 10)}
                      showRank
                      {...imdbCardProps}
                    />
                  )}
                  {streamingTrending.hulu.length > 0 && (
                    <ImdbCarousel
                      heading="Trending on Hulu"
                      subtitle={`Real-time ${streamingTrending.country} chart · click any title to play directly from FTP`}
                      items={streamingTrending.hulu
                        .filter((i) => !dislikedImdbIds.has(i.imdbId))
                        .slice(0, 10)}
                      showRank
                      {...imdbCardProps}
                    />
                  )}
                  {streamingTrending.prime.length > 0 && (
                    <ImdbCarousel
                      heading="Trending on Amazon Prime Video"
                      subtitle={`Real-time ${streamingTrending.country} chart · click any title to play directly from FTP`}
                      items={streamingTrending.prime
                        .filter((i) => !dislikedImdbIds.has(i.imdbId))
                        .slice(0, 10)}
                      showRank
                      {...imdbCardProps}
                    />
                  )}
                </>
              )}

              {(browseFilter === 'netflix' ||
                browseFilter === 'disney' ||
                browseFilter === 'hulu' ||
                browseFilter === 'prime') && (
                <section className="space-y-8">
                  {(() => {
                    const meta =
                      browseFilter === 'netflix'
                        ? {title: 'Trending on Netflix', items: streamingTrending?.netflix ?? []}
                        : browseFilter === 'disney'
                          ? {title: 'Trending on Disney+', items: streamingTrending?.disney ?? []}
                          : browseFilter === 'hulu'
                            ? {title: 'Trending on Hulu', items: streamingTrending?.hulu ?? []}
                            : {
                                title: 'Trending on Amazon Prime Video',
                                items: streamingTrending?.prime ?? [],
                              };
                    const visible = meta.items.filter((i) => !dislikedImdbIds.has(i.imdbId));
                    return (
                      <>
                        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27272E] pb-4">
                          <div>
                            <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                              {meta.title}
                            </h2>
                            <p className="mt-1 text-sm text-zinc-400">
                              Real-time {streamingCountry} rankings · click any title to open it
                              directly from your FTP server in the player
                            </p>
                          </div>
                          {streamingTrending && (
                            <span className="font-mono text-xs text-zinc-500">
                              Updated{' '}
                              {new Date(streamingTrending.updatedAt).toLocaleTimeString(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                        {streamingLoading && visible.length === 0 ? (
                          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
                            {Array.from({length: 10}).map((_, idx) => (
                              <div
                                key={idx}
                                className="aspect-[2/3] animate-pulse rounded-xl bg-zinc-800/70"
                              />
                            ))}
                          </div>
                        ) : visible.length === 0 ? (
                          <p className="py-12 text-center text-sm text-zinc-400">
                            No live titles returned right now for {streamingCountry}. Try switching
                            region or clicking Live to refresh.
                          </p>
                        ) : (
                          <>
                            <ImdbCarousel
                              heading="Top 10 Right Now"
                              items={visible.slice(0, 10)}
                              showRank
                              {...imdbCardProps}
                            />
                            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
                              {visible.map((item) => (
                                <div key={`stream-${item.imdbId}`} className="flex">
                                  <ImdbPosterCard item={item} {...imdbCardProps} />
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                      </>
                    );
                  })()}
                </section>
              )}

              {streamingTrending && browseFilter === 'movies' && (
                <>
                  <ImdbCarousel
                    heading="Netflix Movies"
                    items={streamingTrending.netflix.filter(
                      (i) => i.kind === 'Movie' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Disney+ Movies"
                    items={streamingTrending.disney.filter(
                      (i) => i.kind === 'Movie' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Hulu Movies"
                    items={streamingTrending.hulu.filter(
                      (i) => i.kind === 'Movie' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Amazon Prime Movies"
                    items={streamingTrending.prime.filter(
                      (i) => i.kind === 'Movie' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                </>
              )}

              {streamingTrending && browseFilter === 'series' && (
                <>
                  <ImdbCarousel
                    heading="Netflix Series"
                    items={streamingTrending.netflix.filter(
                      (i) => i.kind === 'Series' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Disney+ Series"
                    items={streamingTrending.disney.filter(
                      (i) => i.kind === 'Series' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Hulu Series"
                    items={streamingTrending.hulu.filter(
                      (i) => i.kind === 'Series' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                  <ImdbCarousel
                    heading="Amazon Prime Series"
                    items={streamingTrending.prime.filter(
                      (i) => i.kind === 'Series' && !dislikedImdbIds.has(i.imdbId),
                    )}
                    {...imdbCardProps}
                  />
                </>
              )}

              {(browseFilter === 'all' || browseFilter === 'library') && (
                <>
                  <MediaCarousel
                    heading={events.length > 0 ? 'Recommended For You' : 'Featured FTP Lineup'}
                    subtitle={
                      events.length > 0
                        ? 'Ranked dynamically by cosine similarity against your watch & like history'
                        : 'Like, watch, or add FTP titles to activate personalized ranking'
                    }
                    items={ranked
                      .filter((r) => !dislikedSet.has(r.item.id))
                      .map((r) => ({item: r.item, matchScore: r.matchScore, reason: r.reason}))}
                    onSelect={handleOpenTitle}
                  />

                  {similarToLastWatched.length > 0 && lastWatchedAnchor && (
                    <MediaCarousel
                      heading={`Because You Watched ${lastWatchedAnchor.title}`}
                      subtitle="Item-to-item similarity across genre, FTP source, era, and synopsis"
                      items={similarToLastWatched}
                      onSelect={handleOpenTitle}
                    />
                  )}

                  <MediaCarousel
                    heading="Continue Watching"
                    items={continueWatching}
                    onSelect={handleOpenTitle}
                  />

                  <MediaCarousel
                    heading="From DhakaFlix (172.16.50.7 / .12 / .14)"
                    subtitle="English Movies, TV-WEB-Series, Hindi Movies & English Movies (1080p)"
                    items={dhakaflixItems}
                    onSelect={handleOpenTitle}
                  />

                  <MediaCarousel
                    heading="From fs.ebox.live"
                    subtitle="Movies and series linked to Exord Online E-Box FTP"
                    items={eboxItems}
                    onSelect={handleOpenTitle}
                  />

                  {myListItems.length > 0 && (
                    <MediaCarousel
                      heading="My List"
                      items={myListItems}
                      onSelect={handleOpenTitle}
                    />
                  )}
                </>
              )}

              <section className="pt-4">
                <div className="flex flex-col gap-4 border-b border-[#27272E] pb-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="shelf-scroll flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                    <button
                      type="button"
                      onClick={() => setSourceFilter('all')}
                      className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                        sourceFilter === 'all'
                          ? 'bg-white text-[#0A0A0C]'
                          : 'text-zinc-400 hover:bg-[#1C1C21] hover:text-white'
                      }`}
                    >
                      All FTP Sources
                    </button>
                    {FTP_SOURCES.map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => setSourceFilter(src.id)}
                        className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                          sourceFilter === src.id
                            ? 'bg-white text-[#0A0A0C]'
                            : 'text-zinc-400 hover:bg-[#1C1C21] hover:text-white'
                        }`}
                      >
                        {src.shortName}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="relative flex-1 sm:w-64">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search FTP library"
                        className="min-h-[40px] w-full rounded-lg border border-[#27272E] bg-[#141417] py-2 pr-3 pl-9 text-sm text-white placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddModal(true)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3.5 py-2 text-sm font-medium text-white transition-colors hover:border-zinc-500 hover:bg-[#27272E] cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add Title</span>
                    </button>
                  </div>
                </div>

                {filteredCatalog.length === 0 ? (
                  <div className="py-16 text-center">
                    <p className="text-base text-zinc-400">No FTP titles match this filter.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSourceFilter('all');
                        setSearchQuery('');
                      }}
                      className="mt-4 rounded-lg bg-[#1C1C21] px-4 py-2 text-sm font-medium text-white hover:bg-[#27272E] cursor-pointer"
                    >
                      Clear filters
                    </button>
                  </div>
                ) : (
                  <div className="mt-8 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {filteredCatalog.map((item) => {
                      const src = getSourceById(item.serviceId);
                      const score = rankedById.get(item.id)?.matchScore ?? null;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleOpenTitle(item)}
                          className="group flex flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E11D48] cursor-pointer"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-[#27272E] bg-[#141417] transition-transform duration-200 group-hover:-translate-y-1">
                            <MediaArtwork title={item} />
                            {typeof item.progressPercent === 'number' &&
                              item.progressPercent > 0 && (
                                <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                                  <div
                                    className="h-full bg-[#E11D48]"
                                    style={{width: `${Math.min(100, item.progressPercent)}%`}}
                                  />
                                </div>
                              )}
                          </div>
                          <h3 className="mt-3 truncate text-[15px] font-semibold text-white group-hover:text-rose-300">
                            {item.title}
                          </h3>
                          <p className="mt-0.5 truncate text-xs text-zinc-400">
                            {typeof score === 'number' && (
                              <>
                                <span className="font-medium text-emerald-400 tabular-nums">
                                  {score}%
                                </span>
                                <span aria-hidden="true"> · </span>
                              </>
                            )}
                            {src.shortName} · <span className="tabular-nums">{item.year}</span> ·{' '}
                            {item.genre}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
          </>
        )}

        {activeTab === 'sources' && (
          <section className="mx-auto max-w-[1440px] px-6 py-10 lg:px-10">
            <SourcesPanel
              savedServers={savedServers}
              activeSession={activeSession}
              portalSyncStatus={portalSyncStatus}
              autoSyncing={autoSyncing}
              onTriggerAutoSync={() => void autoSyncFtpPortals()}
              onSaveServer={handleSaveServer}
              onDeleteServer={handleDeleteServer}
              onSessionChange={setActiveSession}
              onPlayFtpFile={handlePlayFtpFile}
              onAddFtpFileToLibrary={handleAddFtpFileToLibrary}
              onImportPortalTitles={handleImportPortalTitles}
              onPlayDirectUrl={(title, url, subtitleUrl, kind, year) => {
                const fileName = decodeURIComponent(url.split('/').pop() || title);
                let source = 'HTTP FTP';
                try {
                  source = new URL(url).hostname;
                } catch {}
                const watchKey = recordWatchedFile({title, fileName, source});
                setPlayerState({
                  watchKey,
                  fileName,
                  source,
                  title,
                  kind,
                  year,
                  subtitle: url,
                  url: `/api/index/stream?url=${encodeURIComponent(url)}`,
                  initialSubtitleUrl: subtitleUrl
                    ? `/api/subtitles/vtt?url=${encodeURIComponent(subtitleUrl)}`
                    : undefined,
                });
              }}
            />
          </section>
        )}

        {activeTab === 'remote' && (
          <section className="mx-auto max-w-[1440px] px-6 py-10 lg:px-10">
            <RemotePanel
              role={remote.role}
              connected={remote.connected}
              roomCode={remote.roomCode}
              tvConnected={remote.tvConnected}
              phoneCount={remote.phoneCount}
              tvState={remote.tvState}
              error={remote.error}
              catalog={catalog}
              onStartTvMode={remote.startTvMode}
              onPairPhone={remote.pairAsPhone}
              onDisconnect={remote.disconnect}
              onSendCommand={remote.sendCommand}
            />
          </section>
        )}

        {activeTab === 'exports' && (
          <section className="mx-auto max-w-[1440px] space-y-10 px-6 py-10 lg:px-10">
            <ExportsPanel
              catalog={catalog}
              sources={FTP_SOURCES}
              savedServers={savedServers}
            />
            <WatchVaultCard
              vaultStatus={vaultStatus}
              vaultUnlocked={Boolean(vaultToken)}
              vaultBusy={vaultBusy}
              vaultError={vaultError}
              lastSyncedAt={lastSyncedAt}
              watchedFileCount={Object.keys(watchedFiles).length}
              onClaimVault={handleClaimVault}
              onUnlockVault={handleUnlockVault}
              onLockVault={handleLockVault}
              onSyncNow={handleSyncNow}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          </section>
        )}
      </main>
      </div>

      {/* Floating Frosted Pill Bottom Dock (Mobile Only — Cinevia-inspired) */}
      <nav
        className="fixed right-4 bottom-3 left-4 z-40 flex h-[64px] items-center justify-around rounded-full bg-[#161311]/92 px-2 shadow-[0_12px_40px_rgba(0,0,0,0.65)] ring-1 ring-white/12 backdrop-blur-xl md:hidden"
        aria-label="Mobile navigation"
      >
        <button
          type="button"
          onClick={() => {
            setActiveTab('discover');
            setBrowseFilter('all');
          }}
          aria-label="Home"
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
            activeTab === 'discover' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Home className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('remote')}
          aria-label="Remote"
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
            activeTab === 'remote' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Smartphone className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            setSearchInitialImdb(null);
            setSearchInitialQuery('');
            setShowSearchOverlay(true);
          }}
          aria-label="Search FTP"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#FB923C] to-[#EA580C] text-white shadow-[0_0_24px_rgba(249,115,22,0.55)] transition-transform active:scale-95 cursor-pointer"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sources')}
          aria-label="FTP Servers"
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
            activeTab === 'sources' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
          }`}
        >
          <HardDrive className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('exports')}
          aria-label="Exports and Vault"
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
            activeTab === 'exports' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Download className="h-5 w-5" aria-hidden="true" />
        </button>
      </nav>

      {voice.listening && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-[#1C1612]/95 px-5 py-2.5 text-sm font-medium text-white shadow-2xl ring-1 ring-[#F97316]/60 backdrop-blur-xl md:bottom-16"
        >
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#F97316]" />
          <span className="max-w-[220px] truncate">
            {voice.transcript || 'Listening… say "Play", "Pause", "Movies"…'}
          </span>
          <button
            type="button"
            onClick={voice.stop}
            className="text-xs text-zinc-400 hover:text-white cursor-pointer"
          >
            Stop
          </button>
        </div>
      )}

      {selectedSeriesEntry && (
        <SeriesDetailModal
          entry={selectedSeriesEntry}
          isLiked={likedImdbIds.has(selectedSeriesEntry.imdbId)}
          isDisliked={dislikedImdbIds.has(selectedSeriesEntry.imdbId)}
          isSaved={savedImdbIds.has(selectedSeriesEntry.imdbId)}
          rtScore={rtScores[selectedSeriesEntry.imdbId] ?? selectedSeriesEntry.rtScore ?? null}
          onPlayEpisode={(entry, season, episode) => {
            if (typeof season === 'number' && typeof episode === 'number') {
              const tag = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
              void handleDirectPlayStreamingEntry({...entry, title: `${entry.title} ${tag}`});
            } else {
              void handleDirectPlayStreamingEntry(entry);
            }
          }}
          onLike={handleLikeImdb}
          onDislike={handleDislikeImdb}
          onSave={handleSaveImdbToList}
          onClose={() => setSelectedSeriesEntry(null)}
        />
      )}

      {selectedTitle && (
        <TitleDetailModal
          title={selectedTitle}
          hasActiveFtp={Boolean(activeSession)}
          isLiked={likedSet.has(selectedTitle.id)}
          isDisliked={dislikedSet.has(selectedTitle.id)}
          isInMyList={myListSet.has(selectedTitle.id)}
          matchScore={rankedById.get(selectedTitle.id)?.matchScore ?? null}
          matchReason={rankedById.get(selectedTitle.id)?.reason}
          onToggleLike={handleToggleLike}
          onToggleDislike={handleToggleDislike}
          onToggleMyList={handleToggleMyList}
          onWatchEvent={(item) => recordEvent(item, 'watch')}
          onClose={() => setSelectedTitleId(null)}
          onUpdate={handleUpdateTitle}
          onDelete={handleDeleteTitle}
          onPlayFtpPath={handlePlayFtpPath}
          onPlayDirectUrl={(item, url, subtitleUrl) => {
            recordEvent(item, 'watch');
            const fileName = decodeURIComponent(url.split('/').pop() || item.title);
            const source = item.sourcePortal || 'FTP Server';
            const watchKey = recordWatchedFile({
              title: item.title,
              fileName,
              source,
              imdbId: item.imdbId,
              progressPercent: item.progressPercent ?? 0,
            });
            setPlayerState({
              itemId: item.id,
              watchKey,
              fileName,
              source,
              imdbId: item.imdbId,
              title: item.title,
              kind: item.kind,
              year: item.year,
              subtitle: item.sourcePortal || url,
              url: `/api/index/stream?url=${encodeURIComponent(url)}`,
              initialSubtitleUrl: subtitleUrl
                ? `/api/subtitles/vtt?url=${encodeURIComponent(subtitleUrl)}`
                : undefined,
            });
          }}
          onFindAndPlay={(item) => {
            setSearchInitialImdb(null);
            setSearchInitialQuery(item.title);
            setShowSearchOverlay(true);
          }}
          onOpenSourcesTab={() => setActiveTab('sources')}
        />
      )}

      {showAddModal && (
        <AddTitleModal onClose={() => setShowAddModal(false)} onAdd={handleAddTitle} />
      )}

      <FtpSearchOverlay
        isOpen={showSearchOverlay}
        initialQuery={searchInitialQuery || searchInitialImdb?.title || ''}
        selectedImdb={searchInitialImdb}
        autoPlayFirstMatch={Boolean(searchInitialImdb || searchInitialQuery)}
        onClose={() => {
          setShowSearchOverlay(false);
          setSearchInitialImdb(null);
          setSearchInitialQuery('');
        }}
        catalog={catalog}
        activeSession={activeSession}
        likedImdbIds={likedImdbIds}
        dislikedImdbIds={dislikedImdbIds}
        savedImdbIds={savedImdbIds}
        rtScores={rtScores}
        onSelectLibraryTitle={handleOpenTitle}
        onLikeImdb={handleLikeImdb}
        onDislikeImdb={handleDislikeImdb}
        onSaveImdbToList={handleSaveImdbToList}
        onRtScoreLoaded={(imdbId, score) =>
          setRtScores((prev) => ({...prev, [imdbId]: score}))
        }
        onPlayLiveHit={(hit, meta) => {
          if (meta?.imdb) {
            setImdbWatchedItems((prev) => [
              meta.imdb!,
              ...prev.filter((i) => i.imdbId !== meta.imdb!.imdbId),
            ]);
            recordEvent(ensureImdbInCatalog(meta.imdb), 'watch');
          }
          if (hit.sourceType === 'raw-ftp' && hit.ftpPath && activeSession) {
            const fileName = hit.ftpPath.split('/').pop() || hit.title;
            const watchKey = recordWatchedFile({
              title: hit.title,
              fileName,
              source: hit.source,
              ftpPath: hit.ftpPath,
              imdbId: meta?.imdb?.imdbId,
            });
            const streamUrl =
              hit.streamUrl ||
              `/api/ftp/stream?token=${encodeURIComponent(
                activeSession.token,
              )}&path=${encodeURIComponent(hit.ftpPath)}`;
            const initialSubtitleUrl = hit.subtitlePath
              ? `/api/ftp/subtitle?token=${encodeURIComponent(
                  activeSession.token,
                )}&path=${encodeURIComponent(hit.subtitlePath)}`
              : undefined;
            setPlayerState({
              watchKey,
              fileName,
              source: hit.source,
              ftpPath: hit.ftpPath,
              imdbId: meta?.imdb?.imdbId,
              title: hit.title,
              kind: hit.kind,
              year: hit.year ?? undefined,
              subtitle: `${hit.source}${hit.quality ? ` · ${hit.quality}` : ''}`,
              url: streamUrl,
              initialSubtitleUrl,
            });
            showToast(`Playing ${hit.title} from ${hit.source}`);
          } else if (hit.url || hit.streamUrl) {
            const fileName = hit.url
              ? decodeURIComponent(hit.url.split('/').pop() || hit.title)
              : hit.title;
            const watchKey = recordWatchedFile({
              title: hit.title,
              fileName,
              source: hit.source,
              imdbId: meta?.imdb?.imdbId,
            });
            const proxiedUrl =
              hit.streamUrl || `/api/index/stream?url=${encodeURIComponent(hit.url!)}`;
            setPlayerState({
              watchKey,
              fileName,
              source: hit.source,
              imdbId: meta?.imdb?.imdbId,
              title: hit.title,
              kind: hit.kind,
              year: hit.year ?? undefined,
              subtitle: `${hit.source}${hit.quality ? ` · ${hit.quality}` : ''}`,
              url: proxiedUrl,
              initialSubtitleUrl: hit.subtitleUrl
                ? `/api/subtitles/vtt?url=${encodeURIComponent(hit.subtitleUrl)}`
                : undefined,
            });
            showToast(`Playing ${hit.title} from ${hit.source}`);
          }
        }}
        onAddLiveHit={(hit) => {
          const hitMeta = inferPortalMeta(hit.url || hit.source, hit.kind);
          const serviceId: FtpSourceId = hit.sourceType === 'raw-ftp' ? 'ftp' : hitMeta.serviceId;
          handleAddTitle({
            id: `search-${Date.now()}`,
            title: hit.title,
            kind: hit.kind,
            year: hit.year ?? new Date().getFullYear(),
            runtime: hit.quality ? `${hit.quality} stream` : 'FTP Stream',
            rating: 'NR',
            genre: hit.sourceType === 'raw-ftp' ? (hit.kind === 'Series' ? 'Series' : 'FTP Cinema') : hitMeta.genre,
            synopsis: `Added from live FTP search on ${hit.source}.`,
            serviceId,
            sourcePortal: hit.sourceType === 'raw-ftp' ? hit.source : hitMeta.sourceLabel,
            directUrl: hit.url,
            ftpPath: hit.ftpPath,
            subtitlePath: hit.subtitlePath,
            subtitleUrl: hit.subtitleUrl,
            palette: hitMeta.palette,
          });
          showToast(`Saved ${hit.title} to your library.`);
        }}
      />

      {playerState && (
        <VideoPlayerModal
          title={playerState.title}
          kind={playerState.kind}
          year={playerState.year}
          subtitle={playerState.subtitle}
          streamUrl={playerState.url}
          initialSubtitleUrl={playerState.initialSubtitleUrl}
          lastRemoteCommand={remote.role === 'tv' ? remote.lastCommand : null}
          onRemoteStateChange={remote.role === 'tv' ? remote.publishTvState : undefined}
          onCastToTv={
            remote.role === 'phone' && remote.tvConnected
              ? () => {
                  const ok = remote.sendCommand('cast', {
                    title: playerState.title,
                    url: playerState.url,
                    subtitleUrl: playerState.initialSubtitleUrl,
                    kind: playerState.kind,
                    year: playerState.year,
                  });
                  if (ok) showToast(`Sent ${playerState.title} to your TV.`);
                }
              : undefined
          }
          onProgress={(pct) => handleUpdateProgress(playerState.itemId, pct)}
          onSelectEpisode={(ep) => {
            const watchKey = recordWatchedFile({
              title: ep.title,
              fileName: ep.fileName,
              source: playerState.source || 'FTP',
              ftpPath: ep.ftpPath,
              imdbId: playerState.imdbId,
            });
            setPlayerState({
              ...playerState,
              watchKey,
              fileName: ep.fileName,
              ftpPath: ep.ftpPath,
              title: ep.title,
              kind: 'Series',
              subtitle: `${playerState.source || 'FTP'} · ${ep.label}`,
              url: ep.streamUrl,
              initialSubtitleUrl: ep.subtitleUrl,
            });
            showToast(`Playing ${ep.label} · ${ep.title}`);
          }}
          onClose={() => setPlayerState(null)}
        />
      )}

      {remote.role === 'tv' && remote.roomCode && !playerState && (
        <button
          type="button"
          onClick={() => setActiveTab('remote')}
          className="fixed right-5 bottom-20 z-40 inline-flex items-center gap-2.5 rounded-xl border border-[#27272E] bg-[#141417]/95 px-4 py-2.5 text-xs font-medium text-white shadow-xl backdrop-blur-md hover:border-zinc-500 cursor-pointer md:bottom-5"
        >
          <Tv className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <span>TV Code</span>
          <span className="font-mono text-base font-bold tracking-widest text-rose-400">
            {remote.roomCode}
          </span>
          {remote.phoneCount > 0 && (
            <span className="text-emerald-400">· {remote.phoneCount} paired</span>
          )}
        </button>
      )}

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[#27272E] bg-[#141417]/95 px-4 py-2.5 text-sm font-medium text-white shadow-xl backdrop-blur-md md:bottom-6"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
