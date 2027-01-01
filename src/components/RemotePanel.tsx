import {useEffect, useState, type FormEvent} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Cast,
  Check,
  Copy,
  CornerUpLeft,
  Maximize,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Smartphone,
  Subtitles,
  Tv,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type {
  MediaTitle,
  RemoteCommandPayload,
  RemoteCommandType,
  RemoteServerInfo,
  TvRemoteState,
} from '../types';
import type {RemoteRole} from '../lib/useRemoteSocket';
import {useVoiceControl, type ParsedVoiceAction} from '../lib/useVoiceControl';

interface RemotePanelProps {
  role: RemoteRole;
  connected: boolean;
  roomCode: string | null;
  tvConnected: boolean;
  phoneCount: number;
  tvState: TvRemoteState;
  error: string | null;
  catalog: MediaTitle[];
  onStartTvMode: () => void;
  onPairPhone: (code: string) => void;
  onDisconnect: () => void;
  onSendCommand: (command: RemoteCommandType, payload?: RemoteCommandPayload) => boolean;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function RemotePanel({
  role,
  connected,
  roomCode,
  tvConnected,
  phoneCount,
  tvState,
  error,
  catalog,
  onStartTvMode,
  onPairPhone,
  onDisconnect,
  onSendCommand,
}: RemotePanelProps) {
  const [serverInfo, setServerInfo] = useState<RemoteServerInfo | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [tvSearchQuery, setTvSearchQuery] = useState('');
  const [castUrl, setCastUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);

  const handleRemoteVoice = (_raw: string, action: ParsedVoiceAction) => {
    setVoiceFeedback(`Heard: "${_raw}"`);
    setTimeout(() => setVoiceFeedback(null), 3500);
    if (action.type === 'dpad') {
      onSendCommand('nav', {dir: action.dir});
      return;
    }
    if (action.type === 'media') {
      if (action.command === 'play') onSendCommand('play');
      else if (action.command === 'pause') onSendCommand('pause');
      else if (action.command === 'toggle') onSendCommand('toggle');
      else if (action.command === 'mute' || action.command === 'unmute') onSendCommand('mute');
      else if (action.command === 'forward') onSendCommand('seek', {delta: 15});
      else if (action.command === 'rewind') onSendCommand('seek', {delta: -15});
      else if (action.command === 'vol_up') {
        onSendCommand('volume', {value: Math.min(1, tvState.volume + 0.15)});
      } else if (action.command === 'vol_down') {
        onSendCommand('volume', {value: Math.max(0, tvState.volume - 0.15)});
      } else if (action.command === 'subtitles') onSendCommand('subtitles');
      else if (action.command === 'fullscreen') onSendCommand('fullscreen');
      else if (action.command === 'back') onSendCommand('back');
      return;
    }
    if (action.type === 'play_query' || action.type === 'search') {
      onSendCommand('search', {query: action.query});
    }
  };
  const voice = useVoiceControl(handleRemoteVoice);

  useEffect(() => {
    let active = true;
    fetch('/api/remote/info', {cache: 'no-store'})
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RemoteServerInfo | null) => {
        if (active && data) setServerInfo(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(text);
      setTimeout(() => setCopiedUrl(null), 2000);
    } catch {}
  };

  const handlePairSubmit = (e: FormEvent) => {
    e.preventDefault();
    onPairPhone(codeInput);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = tvSearchQuery.trim();
    if (!q) return;
    onSendCommand('search', {query: q});
  };

  const handleCastDirect = (e: FormEvent) => {
    e.preventDefault();
    const raw = castUrl.trim();
    if (!raw) return;
    const isDirectApi = raw.startsWith('/api/');
    const url = isDirectApi ? raw : `/api/index/stream?url=${encodeURIComponent(raw)}`;
    onSendCommand('cast', {
      title: 'Direct Stream',
      url,
      kind: 'Movie',
    });
    setCastUrl('');
  };

  const progressPct =
    tvState.duration > 0 ? Math.min(100, Math.round((tvState.currentTime / tvState.duration) * 100)) : 0;

  const isPhonePaired = role === 'phone' && Boolean(roomCode);
  const castableCatalog = catalog.filter((item) => Boolean(item.directUrl)).slice(0, 12);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27272E] pb-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">Wi-Fi TV Remote</h2>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Control your TV screen straight from your phone when both devices are on the same Wi-Fi.
            Open the TV link below on your TV, then enter its 4-digit pairing code on your phone.
          </p>
        </div>
        {role !== 'off' && (
          <button
            type="button"
            onClick={onDisconnect}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-zinc-200 transition-colors hover:border-rose-500/50 hover:text-white cursor-pointer"
          >
            <span>Disconnect</span>
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {/* Step 1: Same Wi-Fi Setup */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-rose-400">
              <Tv className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">TV Screen Mode</h3>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Use this screen as the TV receiver, or open one of the same-Wi-Fi links in your
                TV&apos;s browser.
              </p>
            </div>
          </div>

          {role === 'tv' && roomCode ? (
            <div className="mt-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-center">
              <p className="text-xs font-medium uppercase tracking-wider text-emerald-300">
                Pairing Code
              </p>
              <p className="mt-1 font-mono text-5xl font-bold tracking-[0.25em] text-white">
                {roomCode}
              </p>
              <p className="mt-2 text-xs text-zinc-300">
                {phoneCount > 0
                  ? `${phoneCount} ${phoneCount === 1 ? 'phone' : 'phones'} connected and ready`
                  : 'Waiting for your phone to enter this code'}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={onStartTvMode}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
            >
              <Tv className="h-4 w-4" aria-hidden="true" />
              <span>Turn This Screen into TV Receiver</span>
            </button>
          )}

          {serverInfo && serverInfo.tvUrls.length > 0 && (
            <div className="mt-5 space-y-2 border-t border-[#27272E] pt-4">
              <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <Wifi className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Open on your TV (same Wi-Fi):</span>
              </p>
              {serverInfo.tvUrls.map((url) => (
                <div
                  key={url}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3 py-2"
                >
                  <span className="truncate font-mono text-xs text-zinc-200">{url}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(url)}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-[#1C1C21] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272E] cursor-pointer"
                  >
                    {copiedUrl === url ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedUrl === url ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-rose-400">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Pair Phone Remote</h3>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Enter the 4-digit code shown on your TV screen to pair this phone over Wi-Fi.
              </p>
            </div>
          </div>

          <form onSubmit={handlePairSubmit} className="mt-5 flex gap-2.5">
            <input
              type="text"
              inputMode="numeric"
              maxLength={5}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
              placeholder="4-digit code"
              className="min-h-[46px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-4 font-mono text-xl font-semibold tracking-[0.25em] text-white placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
            />
            <button
              type="submit"
              disabled={codeInput.length < 4}
              className="inline-flex min-h-[46px] shrink-0 items-center justify-center rounded-lg bg-[#E11D48] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] disabled:opacity-50 cursor-pointer"
            >
              Pair TV
            </button>
          </form>

          {isPhonePaired && (
            <div className="mt-4 flex items-center justify-between rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-xs">
              <span className="font-mono text-zinc-300">Room {roomCode}</span>
              <span className={tvConnected && connected ? 'font-medium text-emerald-400' : 'text-amber-300'}>
                {tvConnected && connected ? 'TV Connected' : 'Waiting for TV...'}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Step 2: Live Touch Remote Controller */}
      {isPhonePaired && (
        <section className="grid gap-6 lg:grid-cols-12">
          {/* Remote Control Pad */}
          <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6 lg:col-span-6">
            <div className="rounded-xl border border-[#27272E] bg-[#0A0A0C] p-4">
              <p className="text-xs text-zinc-500">Now on TV</p>
              <p className="mt-0.5 truncate text-lg font-semibold text-white">
                {tvState.title || 'Browsing Framevault'}
              </p>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#1C1C21]">
                <div
                  className="h-full rounded-full bg-[#E11D48] transition-all duration-300"
                  style={{width: `${progressPct}%`}}
                />
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[11px] tabular-nums text-zinc-400">
                <span>{formatTime(tvState.currentTime)}</span>
                <span>{formatTime(tvState.duration)}</span>
              </div>
            </div>

            {/* Playback Buttons */}
            <div className="mt-5 grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => onSendCommand('seek', {delta: -10})}
                className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl border border-[#27272E] bg-[#1C1C21] text-xs font-medium text-white active:scale-95 cursor-pointer"
              >
                <RotateCcw className="h-5 w-5" aria-hidden="true" />
                <span>-10s</span>
              </button>
              <button
                type="button"
                onClick={() => onSendCommand('toggle')}
                className="flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-[#E11D48] text-sm font-semibold text-white active:scale-95 cursor-pointer"
              >
                {tvState.playing ? (
                  <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-6 w-6 fill-current" aria-hidden="true" />
                )}
                <span>{tvState.playing ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => onSendCommand('seek', {delta: 10})}
                className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl border border-[#27272E] bg-[#1C1C21] text-xs font-medium text-white active:scale-95 cursor-pointer"
              >
                <RotateCw className="h-5 w-5" aria-hidden="true" />
                <span>+10s</span>
              </button>
            </div>

            {voice.supported && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={voice.start}
                  className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-all cursor-pointer ${
                    voice.listening
                      ? 'border-[#F97316] bg-[#F97316]/20 text-[#FDBA74]'
                      : 'border-[#27272E] bg-[#1C1C21] text-zinc-100 hover:border-zinc-500'
                  }`}
                >
                  {voice.listening ? (
                    <MicOff className="h-4 w-4 text-[#FB923C]" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4 text-[#FB923C]" aria-hidden="true" />
                  )}
                  <span>
                    {voice.listening
                      ? voice.transcript || 'Listening… say "pause" or "play ..."'
                      : 'Voice Control TV'}
                  </span>
                </button>
                {(voiceFeedback || voice.error) && (
                  <p className="mt-1.5 text-center text-xs text-zinc-400">
                    {voice.error || voiceFeedback}
                  </p>
                )}
              </div>
            )}

            {/* D-Pad Navigation */}
            <div className="mx-auto mt-6 grid w-56 grid-cols-3 gap-2.5">
              <div />
              <button
                type="button"
                aria-label="Up"
                onClick={() => onSendCommand('nav', {dir: 'up'})}
                className="flex h-14 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-white active:bg-[#E11D48] cursor-pointer"
              >
                <ArrowUp className="h-5 w-5" aria-hidden="true" />
              </button>
              <div />
              <button
                type="button"
                aria-label="Left"
                onClick={() => onSendCommand('nav', {dir: 'left'})}
                className="flex h-14 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-white active:bg-[#E11D48] cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSendCommand('nav', {dir: 'ok'})}
                className="flex h-14 items-center justify-center rounded-xl border border-rose-500/50 bg-[#E11D48]/20 text-sm font-bold text-white active:bg-[#E11D48] cursor-pointer"
              >
                OK
              </button>
              <button
                type="button"
                aria-label="Right"
                onClick={() => onSendCommand('nav', {dir: 'right'})}
                className="flex h-14 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-white active:bg-[#E11D48] cursor-pointer"
              >
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </button>
              <div />
              <button
                type="button"
                aria-label="Down"
                onClick={() => onSendCommand('nav', {dir: 'down'})}
                className="flex h-14 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-white active:bg-[#E11D48] cursor-pointer"
              >
                <ArrowDown className="h-5 w-5" aria-hidden="true" />
              </button>
              <div />
            </div>

            {/* Utility Controls */}
            <div className="mt-6 grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => onSendCommand('back')}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#27272E] bg-[#1C1C21] text-xs font-medium text-white cursor-pointer"
              >
                <CornerUpLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => onSendCommand('subtitles')}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                  tvState.subtitlesOn
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-[#27272E] bg-[#1C1C21] text-zinc-300'
                }`}
              >
                <Subtitles className="h-4 w-4" aria-hidden="true" />
                <span>CC</span>
              </button>
              <button
                type="button"
                onClick={() => onSendCommand('fullscreen')}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#27272E] bg-[#1C1C21] text-xs font-medium text-white cursor-pointer"
              >
                <Maximize className="h-4 w-4" aria-hidden="true" />
                <span>Full</span>
              </button>
            </div>

            {/* Volume Controls */}
            <div className="mt-5 flex items-center gap-3 rounded-xl border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5">
              <button
                type="button"
                aria-label="Toggle mute"
                onClick={() => onSendCommand('mute')}
                className="text-zinc-200 hover:text-white cursor-pointer"
              >
                {tvState.muted ? (
                  <VolumeX className="h-5 w-5 text-rose-400" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={tvState.muted ? 0 : tvState.volume}
                onChange={(e) => onSendCommand('volume', {value: Number(e.target.value)})}
                className="h-1.5 flex-1 accent-[#E11D48] cursor-pointer"
                aria-label="TV volume"
              />
              <span className="w-9 text-right font-mono text-xs tabular-nums text-zinc-400">
                {Math.round((tvState.muted ? 0 : tvState.volume) * 100)}%
              </span>
            </div>
          </div>

          {/* Send Search & Cast to TV */}
          <div className="space-y-6 lg:col-span-6">
            <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
              <h3 className="text-base font-semibold text-white">Send Search to TV</h3>
              <p className="mt-1 text-xs text-zinc-400">
                Type a movie name on your phone to trigger automatic FTP search on the TV.
              </p>
              <form onSubmit={handleSearchSubmit} className="mt-4 flex gap-2">
                <input
                  value={tvSearchQuery}
                  onChange={(e) => setTvSearchQuery(e.target.value)}
                  placeholder="Movie or series title"
                  className="min-h-[42px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 text-sm font-semibold text-white hover:bg-[#F43F5E] cursor-pointer"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </form>
            </div>

            <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
              <h3 className="text-base font-semibold text-white">Play URL on TV</h3>
              <p className="mt-1 text-xs text-zinc-400">
                Send a direct FTP/HTTP video stream straight to your TV player.
              </p>
              <form onSubmit={handleCastDirect} className="mt-4 flex gap-2">
                <input
                  value={castUrl}
                  onChange={(e) => setCastUrl(e.target.value)}
                  placeholder="http://.../movie.mp4"
                  className="min-h-[42px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 text-sm font-medium text-white hover:border-zinc-500 cursor-pointer"
                >
                  <Cast className="h-4 w-4" aria-hidden="true" />
                  <span>Cast</span>
                </button>
              </form>
            </div>

            {castableCatalog.length > 0 && (
              <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
                <h3 className="text-base font-semibold text-white">Quick Cast from Library</h3>
                <ul className="mt-3 divide-y divide-[#27272E]">
                  {castableCatalog.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-white">{item.title}</p>
                        <p className="text-xs text-zinc-500">
                          {item.year} · {item.kind}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onSendCommand('cast', {
                            title: item.title,
                            url: `/api/index/stream?url=${encodeURIComponent(item.directUrl!)}`,
                            subtitleUrl: item.subtitleUrl
                              ? `/api/subtitles/vtt?url=${encodeURIComponent(item.subtitleUrl)}`
                              : undefined,
                            kind: item.kind,
                            year: item.year,
                          })
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#F43F5E] cursor-pointer"
                      >
                        <Cast className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Play on TV</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
