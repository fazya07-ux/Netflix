import {useState, type FormEvent} from 'react';
import {
  ArrowLeft,
  Film,
  Folder,
  LogOut,
  Play,
  Plus,
  Server,
  Trash2,
} from 'lucide-react';
import {formatBytes} from '../data/catalog';
import type {ActiveFtpSession, FtpFileEntry, FtpServerProfile} from '../types';

interface FtpPanelProps {
  savedServers: FtpServerProfile[];
  activeSession: ActiveFtpSession | null;
  onSaveServer: (profile: FtpServerProfile) => void;
  onDeleteServer: (id: string) => void;
  onSessionChange: (session: ActiveFtpSession | null) => void;
  onPlayFile: (file: FtpFileEntry) => void;
  onAddFileToLibrary: (file: FtpFileEntry) => void;
}

export function FtpPanel({
  savedServers,
  activeSession,
  onSaveServer,
  onDeleteServer,
  onSessionChange,
  onPlayFile,
  onAddFileToLibrary,
}: FtpPanelProps) {
  const [label, setLabel] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('21');
  const [user, setUser] = useState('anonymous');
  const [password, setPassword] = useState('');
  const [remotePath, setRemotePath] = useState('/');
  const [secure, setSecure] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const connect = async (e?: FormEvent, preset?: FtpServerProfile) => {
    if (e) e.preventDefault();
    setError(null);
    setNotice(null);
    const targetHost = (preset?.host ?? host).trim();
    if (!targetHost) {
      setError('Enter your FTP server hostname or IP address.');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/ftp/session', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          host: targetHost,
          port: preset?.port ?? (Number(port) || 21),
          user: preset?.user ?? (user.trim() || 'anonymous'),
          password,
          secure: preset?.secure ?? secure,
          path: preset?.defaultPath ?? (remotePath.trim() || '/'),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Unable to connect to the FTP server.');
        return;
      }

      onSessionChange({
        token: data.token,
        host: data.host,
        port: data.port,
        user: data.user,
        secure: data.secure,
        currentPath: data.path,
        folders: data.folders || [],
        files: data.files || [],
      });

      if (!preset) {
        const cleanLabel = label.trim() || data.host;
        onSaveServer({
          id: `${data.host}:${data.port}`,
          label: cleanLabel,
          host: data.host,
          port: data.port,
          user: data.user,
          secure: data.secure,
          defaultPath: data.path,
        });
      }
      setNotice(`Connected to ${data.host}. Select any video file to stream or add to your hub.`);
    } catch {
      setError('Network error while contacting the FTP proxy.');
    } finally {
      setLoading(false);
    }
  };

  const navigate = async (targetPath: string) => {
    if (!activeSession) return;
    setError(null);
    setLoading(true);
    try {
      const response = await fetch('/api/ftp/list', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({token: activeSession.token, path: targetPath}),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || 'Could not open that folder.');
        return;
      }
      onSessionChange({
        ...activeSession,
        currentPath: data.path,
        folders: data.folders || [],
        files: data.files || [],
      });
    } catch {
      setError('Failed to list remote directory.');
    } finally {
      setLoading(false);
    }
  };

  const disconnect = async () => {
    if (!activeSession) return;
    await fetch('/api/ftp/session', {
      method: 'DELETE',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: activeSession.token}),
    }).catch(() => {});
    onSessionChange(null);
    setNotice(null);
  };

  const saveBookmarkOnly = () => {
    const cleanHost = host.trim();
    if (!cleanHost) {
      setError('Enter a hostname first to save this server profile.');
      return;
    }
    const cleanPort = Number(port) || 21;
    onSaveServer({
      id: `${cleanHost}:${cleanPort}`,
      label: label.trim() || cleanHost,
      host: cleanHost,
      port: cleanPort,
      user: user.trim() || 'anonymous',
      secure,
      defaultPath: remotePath.trim() || '/',
    });
    setNotice('Saved server profile (without password) for quick reuse and Web/TV exports.');
    setError(null);
  };

  const parentPath =
    activeSession && activeSession.currentPath !== '/'
      ? activeSession.currentPath.split('/').slice(0, -1).join('/') || '/'
      : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27272E] pb-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">FTP Server</h2>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Connect directly using our Express + basic-ftp bridge. Passwords stay in server memory
            for your active session only and are never saved to disk or embedded in exported files.
          </p>
        </div>
        {activeSession && (
          <button
            type="button"
            onClick={disconnect}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#27272E] cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Disconnect</span>
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && !error && (
        <div className="rounded-lg border border-[#27272E] bg-[#141417] px-4 py-3 text-sm text-zinc-200">
          {notice}
        </div>
      )}

      {!activeSession ? (
        <div className="grid gap-8 lg:grid-cols-12">
          <form
            onSubmit={connect}
            className="space-y-4 rounded-2xl border border-[#27272E] bg-[#141417] p-6 lg:col-span-7"
          >
            <h3 className="text-lg font-semibold text-white">Connect to FTP / FTPS</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ftp-label" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Server name
                </label>
                <input
                  id="ftp-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Home Archive"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ftp-host" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  FTP host or URL
                </label>
                <input
                  id="ftp-host"
                  required
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="ftp.example.com"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="ftp-port" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Port
                </label>
                <input
                  id="ftp-port"
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-sm tabular-nums text-white focus:border-[#E11D48] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ftp-user" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Username
                </label>
                <input
                  id="ftp-user"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="anonymous"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ftp-pass" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Password
                </label>
                <input
                  id="ftp-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Optional"
                  autoComplete="off"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ftp-path" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Starting folder
                </label>
                <input
                  id="ftp-path"
                  value={remotePath}
                  onChange={(e) => setRemotePath(e.target.value)}
                  placeholder="/Movies"
                  className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2.5 self-end pb-2.5 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  checked={secure}
                  onChange={(e) => setSecure(e.target.checked)}
                  className="h-4 w-4 rounded border-[#27272E] bg-[#0A0A0C] accent-[#E11D48]"
                />
                <span>Use TLS encryption (FTPS)</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] disabled:opacity-60 cursor-pointer"
              >
                <Server className="h-4 w-4" aria-hidden="true" />
                <span>{loading ? 'Connecting…' : 'Connect & Browse'}</span>
              </button>
              <button
                type="button"
                onClick={saveBookmarkOnly}
                className="inline-flex min-h-[42px] items-center rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-zinc-200 transition-colors hover:bg-[#27272E] cursor-pointer"
              >
                Save Bookmark
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-[#27272E] bg-[#141417] p-6 lg:col-span-5">
            <h3 className="text-lg font-semibold text-white">Saved Servers</h3>
            <p className="mt-1 text-xs text-zinc-400">
              Bookmarks store host and path only—never passwords. Included inside your Web &amp; TV
              file exports.
            </p>
            {savedServers.length === 0 ? (
              <p className="mt-6 text-sm text-zinc-500">
                No saved FTP servers yet. Connect or bookmark a server to keep it here.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-[#27272E]">
                {savedServers.map((srv) => (
                  <li key={srv.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{srv.label}</p>
                      <p className="truncate font-mono text-xs text-zinc-400">
                        {srv.secure ? 'ftps' : 'ftp'}://{srv.host}:{srv.port}
                        {srv.defaultPath}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setLabel(srv.label);
                          setHost(srv.host);
                          setPort(String(srv.port));
                          setUser(srv.user);
                          setSecure(srv.secure);
                          setRemotePath(srv.defaultPath);
                          void connect(undefined, srv);
                        }}
                        className="rounded-lg bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#E11D48] cursor-pointer"
                      >
                        Connect
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteServer(srv.id)}
                        aria-label={`Remove ${srv.label}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-[#1C1C21] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-6 border-t border-[#27272E] pt-4 text-xs leading-relaxed text-zinc-400">
              For a local home LAN FTP server (like <span className="font-mono">192.168.x.x</span>),
              run this repository on your home network or export the standalone Webfile, TV file, or
              M3U playlist.
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-[#27272E] bg-[#141417]">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#27272E] px-6 py-4">
            <div className="flex min-w-0 items-center gap-3">
              {parentPath && (
                <button
                  type="button"
                  onClick={() => void navigate(parentPath)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#27272E] bg-[#1C1C21] text-white transition-colors hover:bg-[#27272E] cursor-pointer"
                  aria-label="Up one folder"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  {activeSession.host}
                  <span className="ml-2 font-mono text-xs font-normal text-zinc-400">
                    {activeSession.secure ? 'FTPS' : 'FTP'} · port {activeSession.port}
                  </span>
                </p>
                <p className="truncate font-mono text-xs text-zinc-400">
                  {activeSession.currentPath}
                </p>
              </div>
            </div>
            <span className="text-xs text-zinc-400 tabular-nums">
              {activeSession.folders.length} folders · {activeSession.files.length} files
            </span>
          </div>

          {loading ? (
            <div className="px-6 py-12 text-center text-sm text-zinc-400">Loading directory…</div>
          ) : (
            <ul className="divide-y divide-[#27272E]">
              {activeSession.folders.map((folder) => (
                <li key={folder.path}>
                  <button
                    type="button"
                    onClick={() => void navigate(folder.path)}
                    className="flex w-full items-center justify-between gap-4 px-6 py-3.5 text-left transition-colors hover:bg-[#1C1C21] cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <Folder className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-white">{folder.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">Folder</span>
                  </button>
                </li>
              ))}
              {activeSession.files.map((file) => (
                <li
                  key={file.path}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-[#1C1C21]/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Film
                      className={`h-4 w-4 shrink-0 ${file.isVideo ? 'text-[#E11D48]' : 'text-zinc-500'}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{file.name}</p>
                      <p className="font-mono text-xs text-zinc-400 tabular-nums">
                        {formatBytes(file.size)} ·{' '}
                        {file.isVideo ? file.mime : file.isSubtitle ? 'Subtitle' : 'File'}
                        {file.subtitlePath ? ' · Sidecar subtitle ready' : ''}
                      </p>
                    </div>
                  </div>
                  {file.isVideo && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onAddFileToLibrary(file)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272E] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add to Hub</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlayFile(file)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#E11D48] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        <span>Stream</span>
                      </button>
                    </div>
                  )}
                </li>
              ))}
              {activeSession.folders.length === 0 && activeSession.files.length === 0 && (
                <li className="px-6 py-12 text-center text-sm text-zinc-500">
                  This folder is empty.
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
