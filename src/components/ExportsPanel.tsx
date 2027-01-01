import {useMemo} from 'react';
import {Download, FileCode, Smartphone, Tv} from 'lucide-react';
import {
  generateLightweightTvFile,
  generateM3uPlaylist,
  generateStandaloneWebfile,
  triggerFileDownload,
} from '../lib/generators';
import type {FtpServerProfile, FtpSourceDefinition, MediaTitle} from '../types';
import {PWAInstallButton} from './PWAInstallButton';

interface ExportsPanelProps {
  catalog: MediaTitle[];
  sources: FtpSourceDefinition[];
  savedServers: FtpServerProfile[];
}

export function ExportsPanel({catalog, sources, savedServers}: ExportsPanelProps) {
  const webfileContent = useMemo(
    () => generateStandaloneWebfile(catalog, sources, savedServers),
    [catalog, sources, savedServers],
  );
  const tvFileContent = useMemo(
    () => generateLightweightTvFile(catalog, sources, savedServers),
    [catalog, sources, savedServers],
  );
  const m3uContent = useMemo(
    () => generateM3uPlaylist(catalog, savedServers),
    [catalog, savedServers],
  );

  const webKb = Math.max(1, Math.round(new Blob([webfileContent]).size / 1024));
  const tvKb = Math.max(1, Math.round(new Blob([tvFileContent]).size / 1024));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27272E] pb-6">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">Your Three Builds</h2>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Every export packages your FTP movie library ({catalog.length} titles), DhakaFlix{' '}
            <span className="font-mono text-zinc-200">172.16.50.7 / .12 / .14</span> &amp;{' '}
            <span className="font-mono text-zinc-200">fs.ebox.live</span> links, subtitle shortcuts,
            and saved server bookmarks (passwords stripped).
          </p>
        </div>
        <a
          href="/pages.html"
          className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-sm font-medium text-white transition-colors hover:border-zinc-500 hover:bg-[#27272E]"
        >
          <FileCode className="h-4 w-4 text-[#E11D48]" aria-hidden="true" />
          <span>Open Pages Hub</span>
        </a>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <article className="flex flex-col justify-between rounded-2xl border border-[#27272E] bg-[#141417] p-6">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <FileCode className="h-5 w-5 text-white" aria-hidden="true" />
              <span className="font-mono tabular-nums">{webKb} KB · Single HTML</span>
            </div>
            <h3 className="mt-5 text-xl font-semibold text-white">01. Standalone Webfile</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              One self-contained HTML file that runs from disk or any host with zero setup. Includes
              FTP source filters, inline video player, and subtitle search/upload.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              triggerFileDownload('framevault-web.html', webfileContent, 'text/html;charset=utf-8')
            }
            className="mt-6 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-zinc-500 hover:bg-[#27272E] cursor-pointer"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download Webfile</span>
          </button>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-[#E11D48]/50 bg-[#141417] p-6">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <Smartphone className="h-5 w-5 text-[#E11D48]" aria-hidden="true" />
              <span className="font-mono">PWA · Desktop &amp; Mobile</span>
            </div>
            <h3 className="mt-5 text-xl font-semibold text-white">02. Framevault App</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              Full installable FTP cinema app with live directory scanning, auto-fetched subtitles,
              byte-range seeking, and personalized backend recommendations.
            </p>
          </div>
          <div className="mt-6 flex flex-col gap-2">
            <PWAInstallButton variant="primary" label="Install App Now" />
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-[#27272E] bg-[#141417] p-6">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <Tv className="h-5 w-5 text-white" aria-hidden="true" />
              <span className="font-mono tabular-nums">{tvKb} KB · Remote Ready</span>
            </div>
            <h3 className="mt-5 text-xl font-semibold text-white">03. Lightweight TV File</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              Ultra-minimal Smart TV HTML client built for D-pad remotes on LG webOS, Samsung Tizen,
              Fire TV Silk, and Android TV browsers.
            </p>
          </div>
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload('framevault-tv.html', tvFileContent, 'text/html;charset=utf-8')
              }
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#E11D48] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download TV File ({tvKb} KB)</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  'framevault-library.m3u',
                  m3uContent,
                  'audio/x-mpegurl;charset=utf-8',
                )
              }
              className="inline-flex min-h-[38px] w-full items-center justify-center rounded-lg border border-[#27272E] bg-[#1C1C21] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272E] cursor-pointer"
            >
              Export M3U for Kodi / VLC
            </button>
          </div>
        </article>
      </div>
    </div>
  );
}
