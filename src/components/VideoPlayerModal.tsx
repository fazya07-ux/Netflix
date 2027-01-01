import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  Cast,
  ExternalLink,
  Gauge,
  ListVideo,
  Play,
  Search,
  SkipForward,
  Subtitles,
  Upload,
  X,
} from 'lucide-react';
import {shiftVttTimestamps, srtToVtt} from '../lib/subtitles';
import type {IncomingRemoteCommand} from '../lib/useRemoteSocket';
import type {MediaKind, ResolvedEpisode, SubtitleResult, TvRemoteState} from '../types';

type QualityTier = 'original' | '720p' | '480p' | '360p';

const QUALITY_ORDER: QualityTier[] = ['original', '720p', '480p', '360p'];

const QUALITY_LABELS: Record<QualityTier, {short: string; label: string; hint: string}> = {
  original: {short: 'HD', label: 'Original (HD)', hint: 'Direct FTP stream'},
  '720p': {short: '720p', label: '720p · Fast', hint: 'Up to 1.8 Mbps'},
  '480p': {short: '480p', label: '480p · Saver', hint: 'Up to 850 kbps'},
  '360p': {short: '360p', label: '360p · Low Data', hint: 'Up to 450 kbps'},
};

interface NetworkInfoLike {
  downlink?: number;
  effectiveType?: string;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function getNetworkConnection(): NetworkInfoLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {connection?: NetworkInfoLike};
  return nav.connection ?? null;
}

function pickInitialTierFromNetwork(transcodeReady: boolean): QualityTier {
  if (!transcodeReady) return 'original';
  const conn = getNetworkConnection();
  if (!conn) return 'original';
  if (conn.saveData) return '480p';
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return '360p';
  if (conn.effectiveType === '3g') return '480p';
  if (typeof conn.downlink === 'number') {
    if (conn.downlink < 1.1) return '360p';
    if (conn.downlink < 2.2) return '480p';
    if (conn.downlink < 4.0) return '720p';
  }
  return 'original';
}

function buildQualityStreamUrl(baseUrl: string, tier: QualityTier, startSec: number): string {
  if (tier === 'original') return baseUrl;
  try {
    const u = new URL(baseUrl, window.location.origin);
    const params = new URLSearchParams();
    params.set('quality', tier);
    if (startSec >= 1) params.set('start', String(Math.floor(startSec)));

    if (u.pathname === '/api/index/stream') {
      const target = u.searchParams.get('url');
      if (!target) return baseUrl;
      params.set('url', target);
      return `/api/transcode/stream?${params.toString()}`;
    }
    if (u.pathname === '/api/ftp/stream') {
      const token = u.searchParams.get('token');
      const ftpPath = u.searchParams.get('path');
      if (!token || !ftpPath) return baseUrl;
      params.set('token', token);
      params.set('path', ftpPath);
      return `/api/transcode/stream?${params.toString()}`;
    }
  } catch {
    return baseUrl;
  }
  return baseUrl;
}

interface SubtitlePortalLink {
  name: string;
  url: string;
}

interface VideoPlayerModalProps {
  title: string;
  kind?: MediaKind;
  year?: number;
  subtitle?: string;
  streamUrl: string;
  initialSubtitleUrl?: string;
  lastRemoteCommand?: IncomingRemoteCommand | null;
  onRemoteStateChange?: (state: Partial<TvRemoteState>) => void;
  onCastToTv?: () => void;
  onProgress?: (percent: number) => void;
  onSelectEpisode?: (episode: ResolvedEpisode) => void;
  onClose: () => void;
}

export function VideoPlayerModal({
  title,
  kind = 'Movie',
  year,
  subtitle,
  streamUrl,
  initialSubtitleUrl,
  lastRemoteCommand,
  onRemoteStateChange,
  onCastToTv,
  onProgress,
  onSelectEpisode,
  onClose,
}: VideoPlayerModalProps) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showSubPanel, setShowSubPanel] = useState(false);
  const [showEpisodesPanel, setShowEpisodesPanel] = useState(false);
  const [episodes, setEpisodes] = useState<ResolvedEpisode[]>([]);
  const [currentEpIndex, setCurrentEpIndex] = useState(-1);
  const [nextEpisode, setNextEpisode] = useState<ResolvedEpisode | null>(null);
  const [preloadedEpUrl, setPreloadedEpUrl] = useState<string | null>(null);
  const [preloadStatus, setPreloadStatus] = useState<'idle' | 'loading' | 'ready'>('idle');
  const [upNextVisible, setUpNextVisible] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdown, setUpNextCountdown] = useState(10);
  const preloadStartedRef = useRef<string | null>(null);
  const preloadAbortRef = useRef<AbortController | null>(null);
  const preloadVideoRef = useRef<HTMLVideoElement | null>(null);
  const [subQuery, setSubQuery] = useState(title);
  const [searchingSubs, setSearchingSubs] = useState(false);
  const [subResults, setSubResults] = useState<SubtitleResult[]>([]);
  const [subPortals, setSubPortals] = useState<SubtitlePortalLink[]>([]);
  const [rawVtt, setRawVtt] = useState<string>('');
  const [activeSubLabel, setActiveSubLabel] = useState<string>(
    initialSubtitleUrl ? 'FTP sidecar subtitle' : 'Off',
  );
  const [offsetSeconds, setOffsetSeconds] = useState(0);
  const [trackBlobUrl, setTrackBlobUrl] = useState<string | null>(null);
  const [subStatus, setSubStatus] = useState<string | null>(null);
  const [subsEnabled, setSubsEnabled] = useState(true);
  const [transcodeAvailable, setTranscodeAvailable] = useState(false);
  const [qualityMode, setQualityMode] = useState<'auto' | QualityTier>('auto');
  const [activeTier, setActiveTier] = useState<QualityTier>('original');
  const [transcodeOffsetSec, setTranscodeOffsetSec] = useState(0);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [qualityNotice, setQualityNotice] = useState<string | null>(null);
  const [buffering, setBuffering] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastReportedRef = useRef(0);
  const lastStatePushRef = useRef(0);
  const lastCmdIdRef = useRef<number>(lastRemoteCommand?.id ?? 0);
  const stallTimestampsRef = useRef<number[]>([]);
  const stallTimerRef = useRef<number | null>(null);
  const lastSwitchAtRef = useRef(0);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const knownDurationRef = useRef<number>(0);

  const canTranscode = useMemo(
    () =>
      transcodeAvailable &&
      (streamUrl.startsWith('/api/index/stream?') || streamUrl.startsWith('/api/ftp/stream?')),
    [streamUrl, transcodeAvailable],
  );

  const activeStreamUrl = useMemo(
    () =>
      canTranscode ? buildQualityStreamUrl(streamUrl, activeTier, transcodeOffsetSec) : streamUrl,
    [activeTier, canTranscode, streamUrl, transcodeOffsetSec],
  );

  const showNotice = useCallback((msg: string) => {
    setQualityNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setQualityNotice(null), 4200);
  }, []);

  const switchQualityTier = useCallback(
    (nextTier: QualityTier, reason: string, isAuto: boolean) => {
      if (!canTranscode || nextTier === activeTier) return;
      const video = videoRef.current;
      const currentPos =
        video && Number.isFinite(video.currentTime)
          ? (activeTier === 'original' ? 0 : transcodeOffsetSec) + video.currentTime
          : 0;
      if (video && Number.isFinite(video.duration) && video.duration > knownDurationRef.current) {
        knownDurationRef.current = video.duration;
      }

      lastSwitchAtRef.current = Date.now();
      stallTimestampsRef.current = [];
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }

      if (nextTier === 'original') {
        pendingResumeTimeRef.current = currentPos;
        setTranscodeOffsetSec(0);
      } else {
        pendingResumeTimeRef.current = null;
        setTranscodeOffsetSec(Math.floor(currentPos));
      }

      setActiveTier(nextTier);
      setBuffering(true);
      showNotice(
        isAuto
          ? `${reason} — switched to ${QUALITY_LABELS[nextTier].short} to keep playback smooth.`
          : `Switched quality to ${QUALITY_LABELS[nextTier].label}.`,
      );
    },
    [activeTier, canTranscode, showNotice, transcodeOffsetSec],
  );

  // Detect live server-side FFmpeg transcoding support & pick best initial tier from network speed
  useEffect(() => {
    let cancelled = false;
    fetch('/api/transcode/capabilities')
      .then((res) => (res.ok ? (res.json() as Promise<{available?: boolean}>) : null))
      .then((data) => {
        if (cancelled) return;
        const ok = Boolean(data?.available);
        setTranscodeAvailable(ok);
        if (
          ok &&
          (streamUrl.startsWith('/api/index/stream?') || streamUrl.startsWith('/api/ftp/stream?'))
        ) {
          const initial = pickInitialTierFromNetwork(ok);
          setActiveTier(initial);
          if (initial !== 'original') {
            showNotice(
              `Slow connection detected — starting at ${QUALITY_LABELS[initial].short} to prevent buffering.`,
            );
          }
        }
      })
      .catch(() => {
        if (!cancelled) setTranscodeAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showNotice, streamUrl]);

  // Reset state cleanly when playing a new movie/URL
  useEffect(() => {
    setActiveTier('original');
    setQualityMode('auto');
    setTranscodeOffsetSec(0);
    setErrorMessage(null);
    knownDurationRef.current = 0;
    stallTimestampsRef.current = [];
  }, [streamUrl]);

  // Auto-adapt when network quality changes dynamically
  useEffect(() => {
    const conn = getNetworkConnection();
    if (!conn?.addEventListener || !canTranscode || qualityMode !== 'auto') return;
    const onChange = () => {
      const target = pickInitialTierFromNetwork(true);
      const currIdx = QUALITY_ORDER.indexOf(activeTier);
      const targetIdx = QUALITY_ORDER.indexOf(target);
      if (Date.now() - lastSwitchAtRef.current < 12000) return;
      if (targetIdx > currIdx) {
        switchQualityTier(target, 'Network slowed down', true);
      }
    };
    conn.addEventListener('change', onChange);
    return () => conn.removeEventListener?.('change', onChange);
  }, [activeTier, canTranscode, qualityMode, switchQualityTier]);

  useEffect(() => {
    return () => {
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const emitRemoteState = (force = false) => {
    if (!onRemoteStateChange) return;
    const now = Date.now();
    if (!force && now - lastStatePushRef.current < 900) return;
    lastStatePushRef.current = now;
    const video = videoRef.current;
    onRemoteStateChange({
      title,
      view: 'player',
      playing: video ? !video.paused && !video.ended : false,
      currentTime: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
      duration: video && Number.isFinite(video.duration) ? video.duration : 0,
      volume: video ? video.volume : 1,
      muted: video ? video.muted : false,
      subtitlesOn: Boolean(rawVtt && subsEnabled),
    });
  };

  useEffect(() => {
    emitRemoteState(true);
    return () => {
      onRemoteStateChange?.({title: null, playing: false, view: 'home', currentTime: 0, duration: 0});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, streamUrl]);

  useEffect(() => {
    emitRemoteState(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subsEnabled, rawVtt]);

  // Execute live Wi-Fi Phone Remote commands on the TV video player
  useEffect(() => {
    if (!lastRemoteCommand || lastRemoteCommand.id === lastCmdIdRef.current) return;
    lastCmdIdRef.current = lastRemoteCommand.id;
    const video = videoRef.current;
    const {command, payload} = lastRemoteCommand;

    if (command === 'back') {
      onClose();
      return;
    }
    if (command === 'subtitles') {
      setSubsEnabled((prev) => !prev);
      return;
    }
    if (!video) return;

    if (command === 'play') {
      void video.play().catch(() => {});
    } else if (command === 'pause') {
      video.pause();
    } else if (command === 'toggle') {
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    } else if (command === 'seek') {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      if (typeof payload.time === 'number') {
        video.currentTime = Math.max(0, dur ? Math.min(dur, payload.time) : payload.time);
      } else if (typeof payload.delta === 'number') {
        const next = video.currentTime + payload.delta;
        video.currentTime = Math.max(0, dur ? Math.min(dur, next) : next);
      }
      emitRemoteState(true);
    } else if (command === 'volume') {
      if (typeof payload.value === 'number') {
        video.volume = Math.max(0, Math.min(1, payload.value));
        if (video.volume > 0 && video.muted) video.muted = false;
      } else if (typeof payload.delta === 'number') {
        video.volume = Math.max(0, Math.min(1, video.volume + payload.delta));
      }
      emitRemoteState(true);
    } else if (command === 'mute') {
      video.muted = !video.muted;
      emitRemoteState(true);
    } else if (command === 'fullscreen') {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void video.requestFullscreen().catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastRemoteCommand]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Revoke previous blob URL cleanly on change/unmount
  useEffect(() => {
    if (!rawVtt) {
      setTrackBlobUrl(null);
      return;
    }
    const shifted = shiftVttTimestamps(rawVtt, offsetSeconds);
    const blob = new Blob([shifted], {type: 'text/vtt;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    setTrackBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [rawVtt, offsetSeconds]);

  const loadVttFromUrl = async (url: string, label: string) => {
    setSubStatus(`Loading ${label}…`);
    try {
      const res = await fetch(url);
      if (!res.ok) {
        setSubStatus('Could not load that subtitle file.');
        return false;
      }
      const text = await res.text();
      setRawVtt(srtToVtt(text));
      setActiveSubLabel(label);
      setOffsetSeconds(0);
      setSubStatus(`Subtitle active: ${label}`);
      return true;
    } catch {
      setSubStatus('Failed to download subtitle track.');
      return false;
    }
  };

  const searchOnlineSubtitles = async (queryText: string, autoPickFirst = false) => {
    const q = queryText.trim();
    if (!q) return;
    setSearchingSubs(true);
    setSubStatus('Searching English subtitles across OpenSubtitles, YIFY, SubDL & Podnapisi…');
    try {
      const seMatch = q.match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
      const cleanTitle = q.replace(/\bS\d{1,2}[\s._-]*E\d{1,3}\b.*$/i, '').trim() || q;
      const res = await fetch('/api/subtitles/search', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title: cleanTitle,
          kind,
          year,
          season: seMatch ? Number.parseInt(seMatch[1], 10) : undefined,
          episode: seMatch ? Number.parseInt(seMatch[2], 10) : undefined,
        }),
      });
      const data = await res.json();
      const results: SubtitleResult[] = Array.isArray(data.results) ? data.results : [];
      const portals: SubtitlePortalLink[] = Array.isArray(data.portals) ? data.portals : [];
      setSubResults(results);
      setSubPortals(portals);

      const playable = results.filter((r) => !r.externalOnly);
      if (autoPickFirst && playable.length > 0) {
        const preferred =
          playable.find((r) => r.langCode === 'en') ?? playable[0];
        await loadVttFromUrl(
          `/api/subtitles/vtt?url=${encodeURIComponent(preferred.url)}`,
          preferred.label,
        );
      } else if (results.length > 0) {
        setSubStatus(`Found ${results.length} subtitle tracks.`);
      } else {
        setSubStatus('No direct track returned—use the subtitle sites below or upload an .srt file.');
      }
    } catch {
      setSubStatus('Subtitle search failed. Try again or upload a local .srt/.vtt file.');
    } finally {
      setSearchingSubs(false);
    }
  };

  // Auto-load FTP sidecar subtitle when present; otherwise auto-search online subtitles!
  useEffect(() => {
    let cancelled = false;
    async function initSubtitles() {
      if (initialSubtitleUrl) {
        const ok = await loadVttFromUrl(initialSubtitleUrl, 'FTP Sidecar');
        if (ok || cancelled) return;
      }
      if (!cancelled) {
        await searchOnlineSubtitles(title, true);
      }
    }
    void initSubtitles();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSubtitleUrl, title]);

  const handleLocalUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawVtt(srtToVtt(text));
    setActiveSubLabel(file.name);
    setOffsetSeconds(0);
    setSubStatus(`Loaded local subtitle: ${file.name}`);
  };

  // Reset episode countdown state when switching streams and resolve sibling series episodes
  useEffect(() => {
    setUpNextVisible(false);
    setUpNextDismissed(false);
    setUpNextCountdown(10);
    setPreloadStatus('idle');
    setPreloadedEpUrl(null);
    preloadStartedRef.current = null;
    preloadAbortRef.current?.abort();

    let cancelled = false;
    fetch('/api/episodes/resolve', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({streamUrl}),
    })
      .then((res) => (res.ok ? (res.json() as Promise<{
        episodes?: ResolvedEpisode[];
        currentIndex?: number;
        nextEpisode?: ResolvedEpisode | null;
      }>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        const list = Array.isArray(data.episodes) ? data.episodes : [];
        setEpisodes(list);
        setCurrentEpIndex(typeof data.currentIndex === 'number' ? data.currentIndex : -1);
        setNextEpisode(data.nextEpisode ?? null);
      })
      .catch(() => {
        if (!cancelled) {
          setEpisodes([]);
          setCurrentEpIndex(-1);
          setNextEpisode(null);
        }
      });

    return () => {
      cancelled = true;
      preloadAbortRef.current?.abort();
    };
  }, [streamUrl]);

  // Sideload/preload the next episode once current playback is healthy and past initial buffering
  const triggerNextEpisodePreload = useCallback(() => {
    if (!nextEpisode) return;
    if (preloadStartedRef.current === nextEpisode.streamUrl) return;

    // Respect slow connections or data saver so we never starve the active episode
    const conn = getNetworkConnection();
    if (conn?.saveData || conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') {
      return;
    }
    if (qualityMode === 'auto' && activeTier === '360p') return;

    preloadStartedRef.current = nextEpisode.streamUrl;
    setPreloadStatus('loading');
    const controller = new AbortController();
    preloadAbortRef.current = controller;

    // Warm first 3 MB byte range + subtitle in background cache
    const warmVideo = fetch(nextEpisode.streamUrl, {
      headers: {Range: 'bytes=0-3145728'},
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return false;
        await res.arrayBuffer();
        return true;
      })
      .catch(() => false);

    const warmSub = nextEpisode.subtitleUrl
      ? fetch(nextEpisode.subtitleUrl, {signal: controller.signal}).catch(() => null)
      : Promise.resolve(null);

    void Promise.all([warmVideo, warmSub]).then(([ok]) => {
      if (controller.signal.aborted) return;
      if (ok) {
        setPreloadedEpUrl(nextEpisode.streamUrl);
        setPreloadStatus('ready');
      } else {
        setPreloadStatus('idle');
      }
    });
  }, [activeTier, nextEpisode, qualityMode]);

  // Also kick off preload smoothly 15s into playback even on long episodes
  useEffect(() => {
    if (!nextEpisode || preloadStartedRef.current === nextEpisode.streamUrl) return;
    const t = window.setTimeout(() => {
      const video = videoRef.current;
      if (video && !video.paused && video.readyState >= 3) {
        triggerNextEpisodePreload();
      }
    }, 15000);
    return () => window.clearTimeout(t);
  }, [nextEpisode, triggerNextEpisodePreload]);

  // Up Next auto-advance countdown timer
  useEffect(() => {
    if (!upNextVisible || upNextDismissed || !nextEpisode || !onSelectEpisode) return;
    if (upNextCountdown <= 0) {
      setUpNextVisible(false);
      onSelectEpisode(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => {
      setUpNextCountdown((c) => c - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextEpisode, onSelectEpisode, upNextCountdown, upNextDismissed, upNextVisible]);

  const handleTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    emitRemoteState(false);
    const video = e.currentTarget;
    const totalDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : knownDurationRef.current;
    if (!totalDur || !Number.isFinite(totalDur)) return;
    const effectiveTime =
      (activeTier === 'original' ? 0 : transcodeOffsetSec) + video.currentTime;
    const pct = Math.min(100, Math.round((effectiveTime / totalDur) * 100));

    // Trigger next-episode sideloading once 25% watched
    if (pct >= 25 && nextEpisode && preloadStartedRef.current !== nextEpisode.streamUrl) {
      triggerNextEpisodePreload();
    }

    // Show Netflix-style "Up Next" countdown card near the end (>= 92% watched)
    if (pct >= 92 && nextEpisode && onSelectEpisode && !upNextDismissed && !upNextVisible) {
      setUpNextCountdown(10);
      setUpNextVisible(true);
    }

    if (onProgress && (pct >= lastReportedRef.current + 10 || (pct === 100 && lastReportedRef.current !== 100))) {
      lastReportedRef.current = pct;
      onProgress(pct);
    }
  };

  const handleBufferStall = () => {
    setBuffering(true);
    if (!canTranscode || qualityMode !== 'auto') return;
    const idx = QUALITY_ORDER.indexOf(activeTier);
    if (idx >= QUALITY_ORDER.length - 1) return;
    const now = Date.now();
    if (now - lastSwitchAtRef.current < 9000) return;

    const recent = stallTimestampsRef.current.filter((t) => now - t < 18000);
    recent.push(now);
    stallTimestampsRef.current = recent;

    if (recent.length >= 2) {
      switchQualityTier(QUALITY_ORDER[idx + 1], 'FTP buffering detected', true);
      return;
    }

    if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
    stallTimerRef.current = window.setTimeout(() => {
      const video = videoRef.current;
      if (video && !video.paused && video.readyState < 3) {
        switchQualityTier(QUALITY_ORDER[idx + 1], 'Slow FTP speed', true);
      }
    }, 3500);
  };

  const handlePlaying = () => {
    setBuffering(false);
    if (stallTimerRef.current) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    emitRemoteState(true);
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (video) {
      if (Number.isFinite(video.duration) && video.duration > knownDurationRef.current) {
        knownDurationRef.current = video.duration;
      }
      if (pendingResumeTimeRef.current !== null && activeTier === 'original') {
        try {
          video.currentTime = pendingResumeTimeRef.current;
        } catch {}
        pendingResumeTimeRef.current = null;
      }
    }
    emitRemoteState(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-modal-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#27272E] bg-[#0A0A0C] px-6 py-3.5">
        <div className="min-w-0">
          <h2 id="video-modal-title" className="truncate text-lg font-semibold text-white">
            {title}
          </h2>
          <p className="truncate font-mono text-xs text-zinc-400">
            {subtitle || streamUrl} · Subtitles: {activeSubLabel}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {onCastToTv && (
            <button
              type="button"
              onClick={onCastToTv}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#E11D48] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer whitespace-nowrap"
            >
              <Cast className="h-4 w-4" aria-hidden="true" />
              <span>Cast to TV</span>
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowQualityMenu((v) => !v)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                showQualityMenu || activeTier !== 'original'
                  ? 'border-[#E11D48]/70 bg-[#E11D48]/15 text-white'
                  : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
              }`}
            >
              <Gauge className="h-4 w-4" aria-hidden="true" />
              <span>
                {qualityMode === 'auto'
                  ? `Auto · ${QUALITY_LABELS[activeTier].short}`
                  : QUALITY_LABELS[activeTier].short}
              </span>
            </button>

            {showQualityMenu && (
              <div className="absolute right-0 mt-2 z-50 w-56 rounded-xl border border-[#27272E] bg-[#141417]/98 p-1.5 shadow-2xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => {
                    setQualityMode('auto');
                    setShowQualityMenu(false);
                    const rec = pickInitialTierFromNetwork(canTranscode);
                    if (rec !== activeTier) {
                      switchQualityTier(rec, 'Auto quality', true);
                    } else {
                      showNotice('Auto quality enabled — adjusts automatically if FTP slows down.');
                    }
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    qualityMode === 'auto'
                      ? 'bg-[#E11D48]/20 text-white'
                      : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <div>
                    <p className="font-semibold">Auto (Adaptive)</p>
                    <p className="text-[11px] text-zinc-400">
                      {canTranscode ? 'Lowers quality if slow' : 'Direct FTP stream'}
                    </p>
                  </div>
                  {qualityMode === 'auto' && <span className="h-1.5 w-1.5 rounded-full bg-[#E11D48]" />}
                </button>

                {canTranscode && (
                  <div className="mt-1 border-t border-white/10 pt-1">
                    {QUALITY_ORDER.map((tier) => {
                      const info = QUALITY_LABELS[tier];
                      const selected = qualityMode === tier;
                      return (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => {
                            setQualityMode(tier);
                            setShowQualityMenu(false);
                            switchQualityTier(tier, 'Manual', false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#E11D48]/20 text-white'
                              : 'text-zinc-300 hover:bg-white/10'
                          }`}
                        >
                          <div>
                            <p className="font-semibold">{info.label}</p>
                            <p className="text-[11px] text-zinc-400">{info.hint}</p>
                          </div>
                          {selected && <span className="h-1.5 w-1.5 rounded-full bg-[#E11D48]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          {nextEpisode && onSelectEpisode && (
            <button
              type="button"
              onClick={() => onSelectEpisode(nextEpisode)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 cursor-pointer whitespace-nowrap"
            >
              <SkipForward className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>Next · {nextEpisode.label}</span>
            </button>
          )}
          {episodes.length >= 2 && onSelectEpisode && (
            <button
              type="button"
              onClick={() => {
                setShowEpisodesPanel((v) => !v);
                setShowSubPanel(false);
              }}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                showEpisodesPanel
                  ? 'border-[#E11D48] bg-[#E11D48]/15 text-white'
                  : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
              }`}
            >
              <ListVideo className="h-4 w-4" aria-hidden="true" />
              <span>Episodes ({episodes.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowSubPanel((v) => !v);
              setShowEpisodesPanel(false);
            }}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showSubPanel
                ? 'border-[#E11D48] bg-[#E11D48]/15 text-white'
                : 'border-[#27272E] bg-[#1C1C21] text-zinc-200 hover:bg-[#27272E]'
            }`}
          >
            <Subtitles className="h-4 w-4" aria-hidden="true" />
            <span>Subtitles</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#27272E] whitespace-nowrap cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>

      <div className="relative flex flex-1 overflow-hidden">
        <div className="flex flex-1 items-center justify-center p-4 sm:p-6">
          {errorMessage ? (
            <div className="max-w-lg rounded-xl border border-[#27272E] bg-[#141417] p-6 text-center">
              <AlertCircle className="mx-auto h-7 w-7 text-[#E11D48]" aria-hidden="true" />
              <h3 className="mt-3 text-base font-semibold text-white">Playback unavailable</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-300">{errorMessage}</p>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 rounded-lg bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
              >
                Back to library
              </button>
            </div>
          ) : (
            <div className="relative flex w-full max-w-6xl items-center justify-center">
              <video
                ref={videoRef}
                key={activeStreamUrl}
                src={activeStreamUrl}
                controls
                autoPlay
                playsInline
                crossOrigin="anonymous"
                onTimeUpdate={handleTimeUpdate}
                onPlay={handlePlaying}
                onPlaying={handlePlaying}
                onWaiting={handleBufferStall}
                onStalled={handleBufferStall}
                onPause={() => emitRemoteState(true)}
                onVolumeChange={() => emitRemoteState(true)}
                onLoadedMetadata={handleLoadedMetadata}
                onError={() => {
                  if (canTranscode && qualityMode === 'auto' && activeTier !== 'original') {
                    switchQualityTier('original', 'Transcode error', true);
                    return;
                  }
                  setErrorMessage(
                    'Your browser could not decode this stream directly. For MKV/AVI files or BDIX streams outside your ISP network, open the link in VLC or Kodi with the loaded subtitle.',
                  );
                }}
                onEnded={() => {
                  if (nextEpisode && onSelectEpisode && !upNextDismissed) {
                    setUpNextCountdown(5);
                    setUpNextVisible(true);
                  }
                }}
                className="max-h-[82vh] w-full rounded-lg bg-black"
              >
                {trackBlobUrl && subsEnabled && (
                  <track
                    key={trackBlobUrl}
                    kind="subtitles"
                    src={trackBlobUrl}
                    srcLang="en"
                    label={activeSubLabel}
                    default
                  />
                )}
              </video>

              {/* Hidden preload video hint for fast next-episode start */}
              {nextEpisode && preloadStatus === 'ready' && (
                <video
                  ref={preloadVideoRef}
                  src={nextEpisode.streamUrl}
                  preload="metadata"
                  muted
                  aria-hidden="true"
                  className="hidden"
                />
              )}

              {buffering && (
                <div className="pointer-events-none absolute top-4 right-4 rounded-full bg-black/75 px-3 py-1 text-xs font-medium text-zinc-200 ring-1 ring-white/15 backdrop-blur-md">
                  Buffering… {qualityMode === 'auto' && canTranscode ? 'adjusting quality if needed' : ''}
                </div>
              )}

              {qualityNotice && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none absolute bottom-16 left-4 rounded-xl bg-black/82 px-3.5 py-2 text-xs font-medium text-white ring-1 ring-[#E11D48]/50 backdrop-blur-md shadow-xl"
                >
                  {qualityNotice}
                </div>
              )}

              {/* Netflix-style "Up Next" countdown card */}
              {upNextVisible && nextEpisode && onSelectEpisode && (
                <div className="absolute right-5 bottom-16 z-30 w-[300px] overflow-hidden rounded-2xl border border-white/15 bg-[#121215]/95 p-4 shadow-2xl backdrop-blur-xl">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold tracking-wider text-[#E11D48] uppercase">
                        Up Next · {nextEpisode.label}
                      </p>
                      <h4 className="mt-0.5 line-clamp-2 text-sm font-bold text-white">
                        {nextEpisode.title}
                      </h4>
                      <p className="mt-1 text-[11px] text-zinc-400">
                        {preloadedEpUrl === nextEpisode.streamUrl
                          ? 'Preloaded — starts fast'
                          : `Starting in ${upNextCountdown}s`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUpNextVisible(false);
                        setUpNextDismissed(true);
                      }}
                      aria-label="Cancel autoplay"
                      className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setUpNextVisible(false);
                        onSelectEpisode(nextEpisode);
                      }}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-zinc-200 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Play Now ({upNextCountdown}s)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUpNextVisible(false);
                        setUpNextDismissed(true);
                      }}
                      className="min-h-[38px] rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full bg-[#E11D48] transition-all duration-1000 ease-linear"
                      style={{width: `${Math.max(0, Math.min(100, (10 - upNextCountdown) * 10))}%`}}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Series Episodes Drawer */}
        {showEpisodesPanel && episodes.length > 0 && onSelectEpisode && (
          <aside className="flex w-full max-w-sm flex-col border-l border-[#27272E] bg-[#141417] p-5 overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">Episodes</h3>
              <span className="text-xs text-zinc-400 tabular-nums">{episodes.length} total</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              {preloadStatus === 'ready'
                ? 'Next episode is preloaded in the background for fast start.'
                : preloadStatus === 'loading'
                  ? 'Preloading next episode in the background…'
                  : 'Select any episode from this FTP folder to play instantly.'}
            </p>
            <ul className="mt-4 divide-y divide-[#27272E] rounded-xl border border-[#27272E] bg-[#0A0A0C]">
              {episodes.map((ep) => {
                const isCurrent = ep.index === currentEpIndex;
                const isPreloaded = preloadedEpUrl === ep.streamUrl;
                return (
                  <li key={`${ep.index}-${ep.fileName}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setShowEpisodesPanel(false);
                        onSelectEpisode(ep);
                      }}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors cursor-pointer ${
                        isCurrent ? 'bg-[#E11D48]/15' : 'hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-bold tabular-nums ${
                              isCurrent ? 'text-[#E11D48]' : 'text-zinc-400'
                            }`}
                          >
                            {ep.label}
                          </span>
                          {isCurrent && (
                            <span className="text-[10px] font-semibold text-[#E11D48]">Playing</span>
                          )}
                          {!isCurrent && isPreloaded && (
                            <span className="text-[10px] font-semibold text-emerald-400">
                              Preloaded
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-white">
                          {ep.title}
                        </p>
                      </div>
                      <Play
                        className={`h-4 w-4 shrink-0 ${
                          isCurrent ? 'fill-current text-[#E11D48]' : 'text-zinc-400'
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}

        {/* Multi-source Subtitle Drawer */}
        {showSubPanel && (
          <aside className="flex w-full max-w-sm flex-col border-l border-[#27272E] bg-[#141417] p-5 overflow-y-auto">
            <h3 className="text-base font-semibold text-white">English Subtitles</h3>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              All tracks are English-only. Uses FTP sidecars first, then checks OpenSubtitles v3,
              YIFY Subtitles, SubDL, Podnapisi, and Subsource.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void searchOnlineSubtitles(subQuery, false);
              }}
              className="mt-4 flex gap-2"
            >
              <input
                value={subQuery}
                onChange={(e) => setSubQuery(e.target.value)}
                placeholder="Movie or show title"
                className="min-h-[38px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
              />
              <button
                type="submit"
                disabled={searchingSubs}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#E11D48] px-3 text-xs font-semibold text-white hover:bg-[#F43F5E] disabled:opacity-60 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Find</span>
              </button>
            </form>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".srt,.vtt"
                onChange={handleLocalUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 text-xs font-medium text-zinc-200 hover:bg-[#27272E] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload .SRT/.VTT</span>
              </button>
              {rawVtt && (
                <button
                  type="button"
                  onClick={() => {
                    setRawVtt('');
                    setActiveSubLabel('Off');
                    setSubStatus('Subtitles turned off.');
                  }}
                  className="inline-flex min-h-[34px] items-center rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                >
                  Turn Off
                </button>
              )}
            </div>

            {rawVtt && (
              <div className="mt-4 flex items-center justify-between rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3 py-2 text-xs">
                <span className="text-zinc-400">
                  Sync offset: <span className="font-mono text-white">{offsetSeconds.toFixed(1)}s</span>
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOffsetSeconds((v) => Number((v - 0.5).toFixed(1)))}
                    className="rounded bg-[#1C1C21] px-2 py-1 font-mono text-white hover:bg-[#27272E] cursor-pointer"
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    onClick={() => setOffsetSeconds((v) => Number((v + 0.5).toFixed(1)))}
                    className="rounded bg-[#1C1C21] px-2 py-1 font-mono text-white hover:bg-[#27272E] cursor-pointer"
                  >
                    +0.5s
                  </button>
                </div>
              </div>
            )}

            {subStatus && (
              <p className="mt-3 text-xs text-zinc-400">{subStatus}</p>
            )}

            {subResults.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-medium text-zinc-300">Available tracks</p>
                <ul className="divide-y divide-[#27272E] rounded-lg border border-[#27272E] bg-[#0A0A0C]">
                  {subResults.map((sub) => (
                    <li key={sub.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-white">{sub.language}</p>
                        <p className="truncate text-[11px] text-zinc-500">{sub.provider}</p>
                      </div>
                      {sub.externalOnly ? (
                        <a
                          href={sub.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 text-rose-400 hover:text-rose-300"
                        >
                          Open
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void loadVttFromUrl(
                              `/api/subtitles/vtt?url=${encodeURIComponent(sub.url)}`,
                              sub.label,
                            )
                          }
                          className="shrink-0 rounded bg-[#1C1C21] px-2.5 py-1 font-medium text-white hover:bg-[#E11D48] cursor-pointer"
                        >
                          Load
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {subPortals.length > 0 && (
              <div className="mt-5 border-t border-[#27272E] pt-4">
                <p className="mb-2 text-xs font-medium text-zinc-300">Search subtitle websites</p>
                <div className="flex flex-wrap gap-2">
                  {subPortals.map((portal) => (
                    <a
                      key={portal.name}
                      href={portal.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#27272E] bg-[#1C1C21] px-2.5 py-1.5 text-xs text-zinc-200 hover:border-zinc-500 hover:text-white"
                    >
                      <span>{portal.name}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
