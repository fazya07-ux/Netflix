import {useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Film,
  Folder,
  Globe,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Subtitles,
} from 'lucide-react';
import {BDIX_PORTALS, inferPortalMeta} from '../data/catalog';
import {parseDirectoryIndexHtml} from '../lib/indexParser';
import type {
  ActiveFtpSession,
  FtpFileEntry,
  FtpServerProfile,
  MediaTitle,
  ParsedIndexFile,
  ParsedIndexFolder,
} from '../types';
import {FtpPanel} from './FtpPanel';

export interface PortalSyncInfo {
  status: 'syncing' | 'synced' | 'offline';
  count: number;
  message: string;
  updatedAt?: number;
}

interface SourcesPanelProps {
  savedServers: FtpServerProfile[];
  activeSession: ActiveFtpSession | null;
  portalSyncStatus?: Record<string, PortalSyncInfo>;
  autoSyncing?: boolean;
  onTriggerAutoSync?: () => void;
  onSaveServer: (profile: FtpServerProfile) => void;
  onDeleteServer: (id: string) => void;
  onSessionChange: (session: ActiveFtpSession | null) => void;
  onPlayFtpFile: (file: FtpFileEntry) => void;
  onAddFtpFileToLibrary: (file: FtpFileEntry) => void;
  onImportPortalTitles: (titles: MediaTitle[]) => void;
  onPlayDirectUrl: (title: string, url: string, subtitleUrl?: string, kind?: 'Movie' | 'Series', year?: number) => void;
}

function fileToMediaTitle(file: ParsedIndexFile, sourceHostOrUrl: string): MediaTitle {
  const meta = inferPortalMeta(file.url || sourceHostOrUrl, file.kind);
  return {
    id: `idx-${meta.serviceId}-${encodeURIComponent(file.name).slice(0, 28)}-${Date.now()}`,
    title: file.title,
    kind: meta.defaultKind,
    year: file.year ?? new Date().getFullYear(),
    runtime: file.quality ? `${file.quality} stream` : 'FTP Stream',
    rating: 'NR',
    genre: meta.genre,
    synopsis: file.subtitleName
      ? `Fetched from ${meta.sourceLabel} with sidecar subtitle (${file.subtitleName}).`
      : `Fetched from ${meta.sourceLabel}. Auto-searches online subtitles when played.`,
    serviceId: meta.serviceId,
    directUrl: file.url,
    subtitleUrl: file.subtitleUrl,
    sourcePortal: meta.sourceLabel,
    quality: file.quality ?? undefined,
    palette: meta.palette,
  };
}

export function SourcesPanel({
  savedServers,
  activeSession,
  portalSyncStatus = {},
  autoSyncing = false,
  onTriggerAutoSync,
  onSaveServer,
  onDeleteServer,
  onSessionChange,
  onPlayFtpFile,
  onAddFtpFileToLibrary,
  onImportPortalTitles,
  onPlayDirectUrl,
}: SourcesPanelProps) {
  const [subTab, setSubTab] = useState<'bdix' | 'rawftp'>('bdix');
  const [scanUrl, setScanUrl] = useState('http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [currentHost, setCurrentHost] = useState<string>('');
  const [folders, setFolders] = useState<ParsedIndexFolder[]>([]);
  const [files, setFiles] = useState<ParsedIndexFile[]>([]);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteBaseUrl, setPasteBaseUrl] = useState(
    'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/',
  );
  const [pasteHtml, setPasteHtml] = useState('');

  const runLiveScan = async (targetUrl: string) => {
    setScanning(true);
    setScanError(null);
    setScanNotice(null);
    setScanUrl(targetUrl);
    try {
      const res = await fetch('/api/index/fetch', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: targetUrl}),
      });
      const data = await res.json();
      if (!res.ok) {
        setScanError(data.error || 'Could not scan that FTP portal.');
        setFolders([]);
        setFiles([]);
        return;
      }
      setCurrentHost(data.hostname || new URL(targetUrl).hostname);
      setFolders(data.folders || []);
      setFiles(data.files || []);
      const subCount = (data.files || []).filter((f: ParsedIndexFile) => Boolean(f.subtitleUrl)).length;
      setScanNotice(
        `Scanned ${data.hostname}: ${data.folders?.length || 0} folders, ${
          data.files?.length || 0
        } videos (${subCount} with FTP subtitles).`,
      );
    } catch {
      setScanError('Unable to reach the directory scan endpoint.');
    } finally {
      setScanning(false);
    }
  };

  const handleScanSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!scanUrl.trim()) return;
    void runLiveScan(scanUrl.trim());
  };

  const handleParsePastedHtml = (e: FormEvent) => {
    e.preventDefault();
    setScanError(null);
    setScanNotice(null);
    if (!pasteHtml.trim()) {
      setScanError('Paste the directory page HTML source first.');
      return;
    }
    let normalizedBase = pasteBaseUrl.trim() || 'http://172.16.50.7/';
    if (!normalizedBase.startsWith('http')) {
      normalizedBase = `http://${normalizedBase}`;
    }
    try {
      const parsedHost = new URL(normalizedBase).hostname;
      const result = parseDirectoryIndexHtml(pasteHtml, normalizedBase);
      setCurrentHost(parsedHost);
      setFolders(result.folders);
      setFiles(result.files);
      const subCount = result.files.filter((f) => Boolean(f.subtitleUrl)).length;
      setScanNotice(
        `Parsed ${result.folders.length} folders and ${result.files.length} videos (${subCount} paired with sidecar subtitles) from ${parsedHost}.`,
      );
    } catch {
      setScanError('Enter a valid base URL (for example http://172.16.50.7/).');
    }
  };

  const importAllFiles = () => {
    if (files.length === 0) return;
    const host = currentHost || '172.16.50.7';
    const imported = files.map((file) => fileToMediaTitle(file, host));
    onImportPortalTitles(imported);
    setScanNotice(`Imported ${imported.length} FTP titles into Discover.`);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27272E] pb-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">FTP Servers</h2>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Browse and import movies, series, and sidecar subtitles directly from DhakaFlix{' '}
            <span className="font-mono text-zinc-200">172.16.50.7</span>,{' '}
            <span className="font-mono text-zinc-200">172.16.50.12</span>,{' '}
            <span className="font-mono text-zinc-200">172.16.50.14</span>,{' '}
            <span className="font-mono text-zinc-200">fs.ebox.live</span>, or any raw FTP/FTPS server.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#27272E] bg-[#141417] p-1">
          <button
            type="button"
            onClick={() => setSubTab('bdix')}
            className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'bdix' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            HTTP FTP Portals
          </button>
          <button
            type="button"
            onClick={() => setSubTab('rawftp')}
            className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'rawftp' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Raw FTP / FTPS
          </button>
        </div>
      </div>

      {subTab === 'bdix' ? (
        <div className="space-y-8">
          <div className="grid gap-5 md:grid-cols-2">
            {BDIX_PORTALS.map((portal) => {
              const info = portalSyncStatus[portal.baseUrl];
              const categoryBadge =
                portal.category === 'tv-series'
                  ? 'TV-WEB-Series'
                  : portal.category === 'hindi-movies'
                    ? 'Hindi Movies'
                    : portal.category === 'english-movies'
                      ? 'English Movies'
                      : portal.isLanPrivate
                        ? 'Private BDIX'
                        : 'BDIX Portal';
              return (
                <article
                  key={portal.key || portal.baseUrl}
                  className="flex flex-col justify-between rounded-2xl border border-[#27272E] bg-[#141417] p-6"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-[#E11D48]" aria-hidden="true" />
                        <span className="truncate">{portal.baseUrl}</span>
                      </span>
                      <span className="shrink-0">{categoryBadge}</span>
                    </div>
                    <h3 className="mt-3 text-xl font-semibold text-white">{portal.label}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-zinc-300">{portal.description}</p>
                    <p className="mt-2 text-xs leading-relaxed text-zinc-500">{portal.networkNote}</p>
                  </div>
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#27272E] pt-4 text-xs">
                    {info?.status === 'synced' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{info.message}</span>
                      </span>
                    ) : info?.status === 'syncing' || autoSyncing ? (
                      <span className="inline-flex items-center gap-1.5 text-zinc-300">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Auto-syncing on open…</span>
                      </span>
                    ) : (
                      <span className="text-zinc-400">
                        {info?.message || 'Auto-updates whenever you open Framevault on your ISP network.'}
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void runLiveScan(portal.baseUrl)}
                        disabled={scanning}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:text-white disabled:opacity-50 cursor-pointer"
                      >
                        <Folder className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Browse</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => (onTriggerAutoSync ? onTriggerAutoSync() : void runLiveScan(portal.baseUrl))}
                        disabled={scanning || autoSyncing}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:text-white disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${scanning || autoSyncing ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>Re-sync</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-white">Scan Directory URL</h3>
              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                <span>{showPasteBox ? 'Hide HTML importer' : 'Paste directory HTML instead'}</span>
              </button>
            </div>

            <form onSubmit={handleScanSubmit} className="mt-4 flex flex-col gap-3 sm:flex-row">
              <input
                type="url"
                value={scanUrl}
                onChange={(e) => setScanUrl(e.target.value)}
                placeholder="http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/"
                className="min-h-[42px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2 font-mono text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
              />
              <button
                type="submit"
                disabled={scanning}
                className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-lg bg-[#E11D48] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {scanning ? 'Scanning…' : 'Scan Folder'}
              </button>
            </form>

            {showPasteBox && (
              <form
                onSubmit={handleParsePastedHtml}
                className="mt-5 space-y-3 border-t border-[#27272E] pt-5"
              >
                <p className="text-xs leading-relaxed text-zinc-400">
                  When browsing <span className="font-mono">172.16.50.7</span>,{' '}
                  <span className="font-mono">172.16.50.12</span>,{' '}
                  <span className="font-mono">172.16.50.14</span>, or{' '}
                  <span className="font-mono">fs.ebox.live</span>, copy the folder page source and
                  paste it here to extract videos and auto-pair any <span className="font-mono">.srt</span> /{' '}
                  <span className="font-mono">.vtt</span> subtitles.
                </p>
                <input
                  type="url"
                  value={pasteBaseUrl}
                  onChange={(e) => setPasteBaseUrl(e.target.value)}
                  placeholder="http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2 font-mono text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
                <textarea
                  rows={4}
                  value={pasteHtml}
                  onChange={(e) => setPasteHtml(e.target.value)}
                  placeholder='<a href="Dune.Part.Two.2024.1080p.mkv">Dune.Part.Two.2024.1080p.mkv</a>'
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[38px] rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#27272E] cursor-pointer"
                >
                  Parse &amp; Pair Subtitles
                </button>
              </form>
            )}

            {scanError && (
              <p className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                {scanError}
              </p>
            )}
            {scanNotice && !scanError && (
              <p className="mt-4 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-4 py-3 text-sm text-zinc-200">
                {scanNotice}
              </p>
            )}
          </div>

          {(folders.length > 0 || files.length > 0) && (
            <div className="rounded-2xl border border-[#27272E] bg-[#141417]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27272E] px-6 py-4">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Directory Results · {currentHost}
                  </h3>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    {folders.length} folders · {files.length} video files
                  </p>
                </div>
                {files.length > 0 && (
                  <button
                    type="button"
                    onClick={importAllFiles}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Import All to Discover</span>
                  </button>
                )}
              </div>

              <ul className="divide-y divide-[#27272E]">
                {folders.map((folder) => (
                  <li key={folder.url}>
                    <button
                      type="button"
                      onClick={() => void runLiveScan(folder.url)}
                      className="flex w-full items-center justify-between gap-4 px-6 py-3 text-left transition-colors hover:bg-[#1C1C21] cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Folder className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
                        <span className="truncate text-sm font-medium text-white">
                          {folder.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-zinc-500">Open folder</span>
                    </button>
                  </li>
                ))}
                {files.map((file) => (
                  <li
                    key={file.url}
                    className="flex flex-wrap items-center justify-between gap-4 px-6 py-3 transition-colors hover:bg-[#1C1C21]/70"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Film className="h-4 w-4 shrink-0 text-[#E11D48]" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-white">{file.title}</p>
                        <p className="flex flex-wrap items-center gap-1.5 truncate font-mono text-xs text-zinc-400">
                          <span>{file.kind}</span>
                          {file.year && <span>· {file.year}</span>}
                          {file.quality && <span>· {file.quality}</span>}
                          <span>· {file.ext.toUpperCase()}</span>
                          {file.subtitleUrl ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <Subtitles className="h-3 w-3" aria-hidden="true" />
                              FTP sub
                            </span>
                          ) : (
                            <span className="text-zinc-500">· Auto web sub</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onImportPortalTitles([fileToMediaTitle(file, currentHost || '172.16.50.7')]);
                          setScanNotice(`Added "${file.title}" to Discover.`);
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#27272E] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onPlayDirectUrl(
                            file.title,
                            file.url,
                            file.subtitleUrl,
                            file.kind,
                            file.year ?? undefined,
                          )
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#F43F5E] cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        <span>Play</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <FtpPanel
          savedServers={savedServers}
          activeSession={activeSession}
          onSaveServer={onSaveServer}
          onDeleteServer={onDeleteServer}
          onSessionChange={onSessionChange}
          onPlayFile={onPlayFtpFile}
          onAddFileToLibrary={onAddFtpFileToLibrary}
        />
      )}
    </div>
  );
}
