import 'dotenv/config';
import express, {type Request, type Response} from 'express';
import {spawn} from 'child_process';
import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import {Writable} from 'stream';
import {fileURLToPath} from 'url';
import {Client as FtpClient} from 'basic-ftp';
import {WebSocketServer, WebSocket} from 'ws';
import {
  buildImdbPreferenceProfile,
  findSimilarImdbTitles,
  rankImdbItemsForHome,
} from './src/lib/imdbRecommender';
import {parseDirectoryIndexHtml} from './src/lib/indexParser';
import {matchSubtitleFile, normalizeLanguageLabel, srtToVtt} from './src/lib/subtitles';
import type {
  BackendRecommendationsResponse,
  ImdbEntry,
  ImdbFeedResponse,
  RemoteCommandPayload,
  RemoteCommandType,
  RemoteServerInfo,
  RottenTomatoesScore,
  StreamingTrendingResponse,
  SubtitleResult,
  TvRemoteState,
  WatchVaultPayload,
  WatchVaultStatus,
} from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOW_LAN_INDEX = process.env.ALLOW_LAN_INDEX === 'true';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 40;
const MAX_STREAM_CHUNK = 4 * 1024 * 1024;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

const ALLOWED_SUBTITLE_HOSTS = [
  'opensubtitles.org',
  'opensubtitles.com',
  'opensubtitles-v3.strem.io',
  'subs5.strem.io',
  'subdl.com',
  'yifysubtitles.ch',
  'yts-subs.com',
  'podnapisi.net',
];

function isAllowedSubtitleHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return ALLOWED_SUBTITLE_HOSTS.some(
    (allowed) => lower === allowed || lower.endsWith(`.${allowed}`),
  );
}

interface FtpSession {
  token: string;
  host: string;
  port: number;
  user: string;
  password: string;
  secure: boolean;
  resolvedIp: string;
  createdAt: number;
}

const sessions = new Map<string, FtpSession>();

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [token, session] of sessions.entries()) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }
  if (sessions.size > MAX_SESSIONS) {
    const oldest = Array.from(sessions.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt);
    while (sessions.size > MAX_SESSIONS && oldest.length > 0) {
      const [token] = oldest.shift()!;
      sessions.delete(token);
    }
  }
}

function isBlockedIpv4(ip: string, allowPrivateLan = false): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a >= 224) return true;
  if (allowPrivateLan) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isBlockedIp(ip: string, allowPrivateLan = false): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIpv4(ip, allowPrivateLan);
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('::ffff:')) return isBlockedIpv4(lower.slice(7), allowPrivateLan);
    if (lower.startsWith('fe80')) return true;
    if (!allowPrivateLan && (lower.startsWith('fc') || lower.startsWith('fd'))) return true;
    return false;
  }
  return true;
}

function normalizeHostInput(rawHost: string): string {
  let cleaned = rawHost.trim().replace(/^(ftps?|https?):\/\//i, '');
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx !== -1) cleaned = cleaned.slice(0, slashIdx);
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx !== -1) cleaned = cleaned.slice(atIdx + 1);
  return cleaned.trim();
}

function parseHostAndPort(rawHost: string, rawPort?: unknown): {host: string; port: number} {
  const cleaned = normalizeHostInput(rawHost);
  let host = cleaned;
  let port = typeof rawPort === 'number' && Number.isInteger(rawPort) ? rawPort : 21;

  if (cleaned.startsWith('[')) {
    const closeIdx = cleaned.indexOf(']');
    if (closeIdx !== -1) {
      host = cleaned.slice(1, closeIdx);
      const rest = cleaned.slice(closeIdx + 1);
      if (rest.startsWith(':')) {
        const parsed = Number(rest.slice(1));
        if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
      }
    }
  } else {
    const parts = cleaned.split(':');
    if (parts.length === 2 && /^\d+$/.test(parts[1])) {
      host = parts[0];
      const parsed = Number(parts[1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
    }
  }
  return {host, port};
}

async function resolveAllowedHost(host: string, allowPrivateLan = false): Promise<string> {
  if (!host || host.length > 253 || /[\s\0\\]/.test(host)) {
    throw new Error('Enter a valid hostname or IP address.');
  }
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.internal')
  ) {
    throw new Error('Localhost and internal hostnames cannot be accessed from this hosted preview.');
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host, allowPrivateLan)) {
      throw new Error(
        'This private/BDIX IP address is only reachable from your own ISP network. Run locally with ALLOW_LAN_INDEX=true or paste the directory HTML.',
      );
    }
    return host;
  }
  const records = await dns.lookup(host, {all: true, verbatim: true});
  if (!records.length) throw new Error('Could not resolve that hostname.');
  for (const record of records) {
    if (isBlockedIp(record.address, allowPrivateLan)) {
      throw new Error(
        'That hostname resolves to a private network address. Run locally on your ISP network with ALLOW_LAN_INDEX=true.',
      );
    }
  }
  return records[0].address;
}

function sanitizeRemotePath(rawPath: unknown): string {
  const input = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '/';
  if (input.includes('\0')) throw new Error('Invalid path.');
  if (input.split('/').some((seg) => seg === '..')) {
    throw new Error('Path traversal is not permitted.');
  }
  const normalized = path.posix.normalize(input.startsWith('/') ? input : `/${input}`);
  if (!normalized.startsWith('/')) throw new Error('Invalid remote directory path.');
  return normalized;
}

const VIDEO_EXT_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.ts': 'video/mp2t',
};

const SUBTITLE_EXTS = new Set(['.srt', '.vtt']);

function getMediaMime(filename: string): string | null {
  return VIDEO_EXT_MIME[path.posix.extname(filename).toLowerCase()] ?? null;
}

function isSubtitleFilename(filename: string): boolean {
  return SUBTITLE_EXTS.has(path.posix.extname(filename).toLowerCase());
}

async function openFtpClient(session: FtpSession): Promise<FtpClient> {
  const client = new FtpClient(12000);
  client.ftp.verbose = false;
  await client.access({
    host: session.resolvedIp,
    port: session.port,
    user: session.user,
    password: session.password,
    secure: session.secure,
    secureOptions: session.secure ? {servername: session.host} : undefined,
  });
  return client;
}

async function listDirectoryEntries(client: FtpClient, remotePath: string) {
  const rawList = await client.list(remotePath);
  const folders: Array<{name: string; path: string; modifiedAt: string}> = [];
  const files: Array<{
    name: string;
    path: string;
    size: number;
    mime: string;
    isVideo: boolean;
    isSubtitle: boolean;
    subtitlePath?: string;
    modifiedAt: string;
  }> = [];

  for (const item of rawList) {
    if (item.name === '.' || item.name === '..') continue;
    const itemPath = path.posix.join(remotePath, item.name);
    if (item.isDirectory) {
      folders.push({name: item.name, path: itemPath, modifiedAt: item.rawModifiedAt || ''});
    } else if (item.isFile) {
      const mime = getMediaMime(item.name);
      const isSub = isSubtitleFilename(item.name);
      files.push({
        name: item.name,
        path: itemPath,
        size: item.size || 0,
        mime: mime || (isSub ? 'text/vtt' : 'application/octet-stream'),
        isVideo: Boolean(mime),
        isSubtitle: isSub,
        modifiedAt: item.rawModifiedAt || '',
      });
    }
  }

  // Pair sidecar .srt/.vtt subtitle files to video files in the same FTP folder
  const subtitleFiles = files.filter((f) => f.isSubtitle);
  for (const file of files) {
    if (file.isVideo) {
      const matched = matchSubtitleFile(file.name, subtitleFiles);
      if (matched) file.subtitlePath = matched.path;
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort(
    (a, b) =>
      Number(b.isVideo) - Number(a.isVideo) ||
      Number(b.isSubtitle) - Number(a.isSubtitle) ||
      a.name.localeCompare(b.name),
  );
  return {folders, files};
}

class BufferCollectWritable extends Writable {
  private readonly maxBytes: number;
  private chunks: Buffer[] = [];
  private total = 0;

  constructor(maxBytes: number) {
    super();
    this.maxBytes = maxBytes;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.total += chunk.length;
    if (this.total > this.maxBytes) {
      callback(new Error('Subtitle file exceeds 2 MB limit.'));
      return;
    }
    this.chunks.push(chunk);
    callback();
  }

  getText(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

class RangeLimitWritable extends Writable {
  private readonly res: Response;
  private readonly maxBytes: number;
  private written = 0;
  private finished = false;
  private readonly onDone: () => void;

  constructor(res: Response, maxBytes: number, onDone: () => void) {
    super();
    this.res = res;
    this.maxBytes = maxBytes;
    this.onDone = onDone;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (this.finished || this.res.writableEnded || this.res.destroyed) {
      callback();
      return;
    }
    const remaining = this.maxBytes - this.written;
    if (remaining <= 0) {
      this.finished = true;
      this.res.end();
      this.onDone();
      callback();
      return;
    }
    const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    this.written += slice.length;
    const ok = this.res.write(slice);
    if (this.written >= this.maxBytes) {
      this.finished = true;
      this.res.end();
      this.onDone();
      callback();
      return;
    }
    if (ok) callback();
    else this.res.once('drain', () => callback());
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (!this.finished && !this.res.writableEnded && !this.res.destroyed) this.res.end();
    this.finished = true;
    callback();
  }
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string> = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {headers, signal: controller.signal});
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchOpenSubtitlesV3(
  title: string,
  kind: 'Movie' | 'Series',
  year?: number,
  season?: number,
  episode?: number,
): Promise<SubtitleResult[]> {
  const type = kind === 'Series' ? 'series' : 'movie';
  const catalogUrl = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(
    title,
  )}.json`;
  const catalogData = (await fetchJsonWithTimeout(catalogUrl)) as {
    metas?: Array<{id?: string; name?: string; releaseInfo?: string}>;
  } | null;

  const metas = catalogData?.metas ?? [];
  if (metas.length === 0) return [];

  const best =
    (year ? metas.find((m) => (m.releaseInfo || '').includes(String(year))) : undefined) ??
    metas[0];
  const imdbId = best?.id;
  if (!imdbId || !/^tt\d+$/.test(imdbId)) return [];

  const sNum = typeof season === 'number' && season > 0 ? season : 1;
  const eNum = typeof episode === 'number' && episode > 0 ? episode : 1;
  const subId = type === 'series' ? `${imdbId}:${sNum}:${eNum}` : imdbId;
  const subUrl = `https://opensubtitles-v3.strem.io/subtitles/${type}/${encodeURIComponent(
    subId,
  )}.json`;
  const subData = (await fetchJsonWithTimeout(subUrl)) as {
    subtitles?: Array<{
      id?: string;
      url?: string;
      lang?: string;
      movieReleaseName?: string;
      releaseGroup?: string;
    }>;
  } | null;

  const results: SubtitleResult[] = [];
  for (const sub of subData?.subtitles ?? []) {
    if (!sub.url || !sub.url.startsWith('https://')) continue;
    const norm = normalizeLanguageLabel(sub.lang || 'en');
    if (norm.code !== 'en') continue;
    const release = sub.movieReleaseName || sub.releaseGroup || 'OpenSubtitles v3';
    results.push({
      id: `osv3-${sub.id || results.length}`,
      provider: 'OpenSubtitles v3',
      language: 'English',
      langCode: 'en',
      label: `English · ${release}`,
      url: sub.url,
      format: sub.url.toLowerCase().includes('.vtt') ? 'vtt' : 'srt',
    });
    if (results.length >= 16) break;
  }
  return results;
}

async function searchYifyEnglishSubtitles(
  title: string,
  kind: 'Movie' | 'Series',
  year?: number,
): Promise<SubtitleResult[]> {
  if (kind === 'Series') return [];
  try {
    const catalogUrl = `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(
      title,
    )}.json`;
    const catalogData = (await fetchJsonWithTimeout(catalogUrl)) as {
      metas?: Array<{id?: string; releaseInfo?: string}>;
    } | null;
    const metas = catalogData?.metas ?? [];
    const best =
      (year ? metas.find((m) => (m.releaseInfo || '').includes(String(year))) : undefined) ??
      metas[0];
    const imdbId = best?.id;
    if (!imdbId || !/^tt\d+$/.test(imdbId)) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let html = '';
    try {
      const res = await fetch(`https://yifysubtitles.ch/movie-imdb/${imdbId}`, {
        headers: {'User-Agent': 'Mozilla/5.0 Framevault/1.0'},
        signal: controller.signal,
      });
      if (!res.ok) return [];
      html = (await res.text()).slice(0, 300_000);
    } finally {
      clearTimeout(timer);
    }

    const matches = Array.from(
      html.matchAll(/href="(\/subtitles\/[^"]*english[^"]*)"/gi),
    );
    const seen = new Set<string>();
    const results: SubtitleResult[] = [];
    for (const m of matches) {
      const href = m[1];
      if (seen.has(href)) continue;
      seen.add(href);
      const slug = href.split('/').pop() || 'english';
      results.push({
        id: `yify-${results.length}`,
        provider: 'YIFY Subtitles',
        language: 'English',
        langCode: 'en',
        label: `English · ${slug.replace(/-/g, ' ')}`,
        url: `https://yifysubtitles.ch${href}`,
        format: 'srt',
        externalOnly: true,
      });
      if (results.length >= 6) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function searchOpenSubtitlesRestApi(
  title: string,
  year?: number,
): Promise<SubtitleResult[]> {
  const apiKey = process.env.OPENSUBTITLES_API_KEY;
  if (!apiKey) return [];
  const params = new URLSearchParams({query: title, languages: 'en'});
  if (year) params.set('year', String(year));
  const data = (await fetchJsonWithTimeout(
    `https://api.opensubtitles.com/api/v1/subtitles?${params.toString()}`,
    {'Api-Key': apiKey, 'User-Agent': 'Framevault/1.0'},
  )) as {
    data?: Array<{
      id?: string;
      attributes?: {language?: string; release?: string; url?: string};
    }>;
  } | null;

  const results: SubtitleResult[] = [];
  for (const row of data?.data ?? []) {
    const attr = row.attributes;
    if (!attr?.url) continue;
    const norm = normalizeLanguageLabel(attr.language || 'en');
    if (norm.code !== 'en') continue;
    results.push({
      id: `osapi-${row.id || results.length}`,
      provider: 'OpenSubtitles API',
      language: 'English',
      langCode: 'en',
      label: `English · ${attr.release || 'OpenSubtitles'}`,
      url: attr.url,
      format: 'srt',
      externalOnly: true,
    });
    if (results.length >= 8) break;
  }
  return results;
}

async function searchSubdlApi(title: string, year?: number): Promise<SubtitleResult[]> {
  const apiKey = process.env.SUBDL_API_KEY;
  if (!apiKey) return [];
  const params = new URLSearchParams({
    api_key: apiKey,
    film_name: title,
    languages: 'EN',
    subs_per_page: '8',
  });
  if (year) params.set('year', String(year));
  const data = (await fetchJsonWithTimeout(
    `https://api.subdl.com/api/v1/subtitles?${params.toString()}`,
  )) as {
    subtitles?: Array<{release_name?: string; language?: string; url?: string}>;
  } | null;

  const results: SubtitleResult[] = [];
  for (const row of data?.subtitles ?? []) {
    if (!row.url) continue;
    const norm = normalizeLanguageLabel(row.language || 'en');
    if (norm.code !== 'en') continue;
    const fullUrl = row.url.startsWith('http') ? row.url : `https://dl.subdl.com${row.url}`;
    results.push({
      id: `subdl-${results.length}`,
      provider: 'SubDL',
      language: 'English',
      langCode: 'en',
      label: `English · ${row.release_name || 'SubDL'}`,
      url: fullUrl,
      format: 'srt',
      externalOnly: true,
    });
  }
  return results;
}

interface RawCinemetaItem {
  id?: string;
  type?: string;
  name?: string;
  releaseInfo?: string;
  released?: string | null;
  imdbRating?: string | number | null;
  runtime?: string;
  genres?: string[];
  description?: string;
  poster?: string;
  background?: string;
  cast?: string[];
}

const ALLOWED_IMAGE_HOSTS = ['images.metahub.space', 'm.media-amazon.com', 'imdb-api.com'];

function sanitizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const ok = ALLOWED_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    return ok ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function parseYear(releaseInfo?: string, released?: string | null): number | null {
  const fromRelease = typeof releaseInfo === 'string' ? releaseInfo.match(/\b(19\d{2}|20\d{2})\b/) : null;
  if (fromRelease) return Number(fromRelease[1]);
  const fromDate = typeof released === 'string' ? released.match(/\b(19\d{2}|20\d{2})\b/) : null;
  if (fromDate) return Number(fromDate[1]);
  return null;
}

function normalizeCinemetaItem(raw: RawCinemetaItem, fallbackKind: 'Movie' | 'Series'): ImdbEntry | null {
  const imdbId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const title = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!/^tt\d+$/.test(imdbId) || !title) return null;

  const ratingNum =
    raw.imdbRating !== null && raw.imdbRating !== undefined && String(raw.imdbRating).trim() !== ''
      ? Number(raw.imdbRating)
      : NaN;
  const imdbRating = Number.isFinite(ratingNum) && ratingNum > 0 && ratingNum <= 10 ? Number(ratingNum.toFixed(1)) : null;

  const kind: 'Movie' | 'Series' = raw.type === 'series' ? 'Series' : raw.type === 'movie' ? 'Movie' : fallbackKind;
  const releaseInfo = typeof raw.releaseInfo === 'string' ? raw.releaseInfo.trim() : '';
  const released = typeof raw.released === 'string' && raw.released.trim() ? raw.released.trim() : null;

  const posterCandidate = sanitizeImageUrl(raw.poster);
  const posterUrl = posterCandidate
    ? posterCandidate.replace('/poster/small/', '/poster/medium/')
    : `https://images.metahub.space/poster/medium/${imdbId}/img`;

  const backdropUrl = sanitizeImageUrl(raw.background) || `https://images.metahub.space/background/medium/${imdbId}/img`;

  return {
    imdbId,
    title,
    kind,
    year: parseYear(releaseInfo, released),
    releaseInfo: releaseInfo || (released ? released.slice(0, 4) : ''),
    released,
    imdbRating,
    runtime: typeof raw.runtime === 'string' && raw.runtime.trim() ? raw.runtime.trim() : null,
    genres: Array.isArray(raw.genres)
      ? raw.genres.filter((g): g is string => typeof g === 'string' && g.trim().length > 0).slice(0, 4)
      : [],
    synopsis: typeof raw.description === 'string' ? raw.description.trim() : '',
    posterUrl,
    backdropUrl,
    cast: Array.isArray(raw.cast)
      ? raw.cast.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 5)
      : undefined,
  };
}

function dedupeImdb(items: ImdbEntry[]): ImdbEntry[] {
  const seen = new Set<string>();
  const out: ImdbEntry[] = [];
  for (const item of items) {
    if (seen.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    out.push(item);
  }
  return out;
}

async function fetchCinemetaList(pathSuffix: string, fallbackKind: 'Movie' | 'Series'): Promise<ImdbEntry[]> {
  const data = (await fetchJsonWithTimeout(`https://v3-cinemeta.strem.io/${pathSuffix}`, {}, 8000)) as {
    metas?: RawCinemetaItem[];
  } | null;
  const metas = Array.isArray(data?.metas) ? data.metas : [];
  const normalized: ImdbEntry[] = [];
  for (const raw of metas) {
    const entry = normalizeCinemetaItem(raw, fallbackKind);
    if (entry) normalized.push(entry);
  }
  return dedupeImdb(normalized);
}

let cachedImdbFeed: {data: ImdbFeedResponse; expiresAt: number} | null = null;
const IMDB_CACHE_TTL_MS = 15 * 60 * 1000;

const VAULT_TOKEN_SECRET =
  process.env.HISTORY_TOKEN_SECRET && process.env.HISTORY_TOKEN_SECRET.trim()
    ? process.env.HISTORY_TOKEN_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');
const VAULT_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function getVaultBaseDir(): string {
  const custom = (process.env.WATCH_HISTORY_DIR || '').trim();
  return custom ? path.resolve(custom) : path.resolve(__dirname, 'data');
}

function getVaultFilePath(filename: string): string {
  const baseDir = getVaultBaseDir();
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid vault file path.');
  }
  return resolved;
}

function ensureVaultDir(): void {
  const baseDir = getVaultBaseDir();
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, {recursive: true});
  }
}

function atomicWriteJson(filename: string, data: unknown): void {
  ensureVaultDir();
  const target = getVaultFilePath(filename);
  const tmp = getVaultFilePath(`${filename}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), {encoding: 'utf8', mode: 0o600});
  fs.renameSync(tmp, target);
}

interface VaultAuthRecord {
  salt: string;
  hash: string;
  claimedAt: number;
}

function readVaultAuthRecord(): VaultAuthRecord | null {
  try {
    const file = getVaultFilePath('watch-vault.auth.json');
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as VaultAuthRecord;
    if (typeof parsed?.salt === 'string' && typeof parsed?.hash === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function getVaultAuthMode(): WatchVaultStatus['mode'] {
  if ((process.env.WATCH_HISTORY_SECRET || '').trim().length > 0) return 'env_secret';
  if (readVaultAuthRecord()) return 'claimed_passphrase';
  return 'unclaimed';
}

function hashPassphrase(passphrase: string, saltHex?: string): {salt: string; hash: string} {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passphrase, salt, 64).toString('hex');
  return {salt, hash: derived};
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function verifyVaultPassphrase(candidate: string): boolean {
  if (!candidate || candidate.length < 4) return false;
  const envSecret = (process.env.WATCH_HISTORY_SECRET || '').trim();
  if (envSecret.length > 0) {
    return timingSafeTextEqual(candidate, envSecret);
  }
  const record = readVaultAuthRecord();
  if (!record) return false;
  const {hash} = hashPassphrase(candidate, record.salt);
  const bufA = Buffer.from(hash, 'hex');
  const bufB = Buffer.from(record.hash, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function issueVaultToken(): string {
  const payload = Buffer.from(
    JSON.stringify({exp: Date.now() + VAULT_TOKEN_TTL_MS, nonce: crypto.randomBytes(8).toString('hex')}),
    'utf8',
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', VAULT_TOKEN_SECRET)
    .update(payload, 'utf8')
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyVaultBearerToken(authHeader: unknown): boolean {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', VAULT_TOKEN_SECRET)
    .update(payload, 'utf8')
    .digest('base64url');
  if (!timingSafeTextEqual(sig, expected)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {exp?: number};
    return typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function emptyVaultPayload(): WatchVaultPayload {
  return {
    schemaVersion: 2,
    updatedAt: 0,
    watchedFiles: {},
    catalog: [],
    events: [],
    likedIds: [],
    dislikedIds: [],
    myListIds: [],
    imdbLikedItems: [],
    imdbDislikedItems: [],
    imdbWatchedItems: [],
  };
}

function readWatchVault(): WatchVaultPayload {
  try {
    const file = getVaultFilePath('watch-vault.json');
    if (!fs.existsSync(file)) return emptyVaultPayload();
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<WatchVaultPayload>;
    return {
      schemaVersion: 2,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      watchedFiles: raw.watchedFiles && typeof raw.watchedFiles === 'object' ? raw.watchedFiles : {},
      catalog: Array.isArray(raw.catalog) ? raw.catalog : [],
      events: Array.isArray(raw.events) ? raw.events : [],
      likedIds: Array.isArray(raw.likedIds) ? raw.likedIds : [],
      dislikedIds: Array.isArray(raw.dislikedIds) ? raw.dislikedIds : [],
      myListIds: Array.isArray(raw.myListIds) ? raw.myListIds : [],
      imdbLikedItems: Array.isArray(raw.imdbLikedItems) ? raw.imdbLikedItems : [],
      imdbDislikedItems: Array.isArray(raw.imdbDislikedItems) ? raw.imdbDislikedItems : [],
      imdbWatchedItems: Array.isArray(raw.imdbWatchedItems) ? raw.imdbWatchedItems : [],
    };
  } catch {
    return emptyVaultPayload();
  }
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  const globalJsonParser = express.json({limit: '128kb'});
  app.use((req, res, next) => {
    if (req.path === '/api/history' && req.method === 'PUT') return next();
    return globalJsonParser(req, res, next);
  });

  // ---- Wi-Fi Phone-to-TV Remote Control (server-authoritative pairing rooms) ----
  const REMOTE_COMMANDS = new Set<RemoteCommandType>([
    'play',
    'pause',
    'toggle',
    'seek',
    'volume',
    'mute',
    'subtitles',
    'fullscreen',
    'back',
    'nav',
    'search',
    'cast',
  ]);
  const MAX_REMOTE_ROOMS = 100;
  const ROOM_IDLE_TTL_MS = 15 * 60 * 1000;

  interface RemoteRoom {
    code: string;
    tv: WebSocket | null;
    phones: Set<WebSocket>;
    state: TvRemoteState;
    updatedAt: number;
  }

  const remoteRooms = new Map<string, RemoteRoom>();
  const socketRoomMap = new WeakMap<WebSocket, {code: string; role: 'tv' | 'phone'}>();
  const failedPairAttempts = new Map<string, {count: number; resetAt: number}>();

  const defaultTvState = (): TvRemoteState => ({
    title: null,
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    subtitlesOn: true,
    view: 'home',
  });

  const generateRoomCode = (): string => {
    for (let i = 0; i < 40; i++) {
      const code = String(crypto.randomInt(1000, 10000));
      if (!remoteRooms.has(code)) return code;
    }
    return String(crypto.randomInt(10000, 99999));
  };

  const sendWsJson = (ws: WebSocket | null, payload: unknown): void => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  };

  const broadcastRoomPresence = (room: RemoteRoom): void => {
    const msg = {
      type: 'presence',
      tvConnected: Boolean(room.tv && room.tv.readyState === WebSocket.OPEN),
      phoneCount: room.phones.size,
      code: room.code,
    };
    sendWsJson(room.tv, msg);
    for (const phone of room.phones) sendWsJson(phone, msg);
  };

  const cleanupRemoteRooms = (): void => {
    const now = Date.now();
    for (const [code, room] of remoteRooms.entries()) {
      const tvAlive = Boolean(room.tv && room.tv.readyState === WebSocket.OPEN);
      if (!tvAlive && room.phones.size === 0 && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
        remoteRooms.delete(code);
      }
    }
    for (const [ip, rec] of failedPairAttempts.entries()) {
      if (rec.resetAt <= now) failedPairAttempts.delete(ip);
    }
  };
  setInterval(cleanupRemoteRooms, 60_000).unref();

  const isSafeCastUrl = (raw: unknown): raw is string => {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return false;
    const trimmed = raw.trim();
    if (trimmed.startsWith('/api/')) return true;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  };

  const getLanIpv4Addresses = (): string[] => {
    const nets = os.networkInterfaces();
    const ips: string[] = [];
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          ips.push(info.address);
        }
      }
    }
    return ips;
  };

  app.get('/api/remote/info', (_req: Request, res: Response) => {
    const lanIps = getLanIpv4Addresses();
    const info: RemoteServerInfo = {
      port: PORT,
      lanIps,
      tvUrls: lanIps.map((ip) => `http://${ip}:${PORT}/?tv=1`),
      activeRooms: remoteRooms.size,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(info);
  });

  // Public metadata only (never exposes watch history before unlocking)
  app.get('/api/history/status', (_req: Request, res: Response) => {
    const vault = readWatchVault();
    const status: WatchVaultStatus = {
      mode: getVaultAuthMode(),
      hasSavedHistory: vault.updatedAt > 0,
      updatedAt: vault.updatedAt > 0 ? vault.updatedAt : null,
      watchedFileCount: Object.keys(vault.watchedFiles).length,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(status);
  });

  // First-run passphrase claim (only active when WATCH_HISTORY_SECRET is unset & no hash claimed yet)
  app.post('/api/history/claim', (req: Request, res: Response) => {
    if (getVaultAuthMode() !== 'unclaimed') {
      res.status(409).json({
        error: 'Watch vault is already protected. Enter your passphrase to unlock it.',
      });
      return;
    }
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase.trim() : '';
    if (passphrase.length < 6 || passphrase.length > 128) {
      res.status(400).json({error: 'Choose a passphrase between 6 and 128 characters.'});
      return;
    }
    const {salt, hash} = hashPassphrase(passphrase);
    atomicWriteJson('watch-vault.auth.json', {salt, hash, claimedAt: Date.now()});
    const token = issueVaultToken();
    res.setHeader('Cache-Control', 'no-store');
    res.json({token, mode: 'claimed_passphrase', expiresInMs: VAULT_TOKEN_TTL_MS});
  });

  // Unlock persistent watch vault using WATCH_HISTORY_SECRET (or claimed fallback hash)
  app.post('/api/history/unlock', (req: Request, res: Response) => {
    const mode = getVaultAuthMode();
    if (mode === 'unclaimed') {
      res.status(409).json({error: 'No vault passphrase has been set up yet.'});
      return;
    }
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase.trim() : '';
    if (!verifyVaultPassphrase(passphrase)) {
      res.status(401).json({error: 'Incorrect vault passphrase.'});
      return;
    }
    const token = issueVaultToken();
    res.setHeader('Cache-Control', 'no-store');
    res.json({token, mode, expiresInMs: VAULT_TOKEN_TTL_MS});
  });

  app.get('/api/history', (req: Request, res: Response) => {
    if (!verifyVaultBearerToken(req.headers.authorization)) {
      res.status(401).json({error: 'Unlock your Watch Vault to load saved history.'});
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(readWatchVault());
  });

  app.put('/api/history', express.json({limit: '1mb'}), (req: Request, res: Response) => {
    if (!verifyVaultBearerToken(req.headers.authorization)) {
      res.status(401).json({error: 'Unlock your Watch Vault to save history.'});
      return;
    }
    const body = req.body as Partial<WatchVaultPayload> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({error: 'Invalid watch history payload.'});
      return;
    }

    const sanitizedWatchedFiles: WatchVaultPayload['watchedFiles'] = {};
    if (body.watchedFiles && typeof body.watchedFiles === 'object' && !Array.isArray(body.watchedFiles)) {
      const entries = Object.entries(body.watchedFiles).slice(0, 2000);
      for (const [rawKey, rawVal] of entries) {
        if (
          !rawKey ||
          rawKey === '__proto__' ||
          rawKey === 'constructor' ||
          rawKey === 'prototype' ||
          rawKey.length > 512 ||
          !rawVal ||
          typeof rawVal !== 'object'
        ) {
          continue;
        }
        const rec = rawVal as unknown as Record<string, unknown>;
        const title = typeof rec.title === 'string' ? rec.title.slice(0, 240) : '';
        const fileName = typeof rec.fileName === 'string' ? rec.fileName.slice(0, 320) : '';
        if (!title && !fileName) continue;
        const progressRaw = typeof rec.progressPercent === 'number' && Number.isFinite(rec.progressPercent)
          ? Math.max(0, Math.min(100, Math.round(rec.progressPercent)))
          : 0;
        const lastWatchedAt =
          typeof rec.lastWatchedAt === 'number' && Number.isFinite(rec.lastWatchedAt)
            ? rec.lastWatchedAt
            : Date.now();
        sanitizedWatchedFiles[rawKey] = {
          key: rawKey,
          title: title || fileName,
          fileName: fileName || title,
          source: typeof rec.source === 'string' ? rec.source.slice(0, 160) : 'FTP Server',
          ...(typeof rec.ftpPath === 'string' ? {ftpPath: rec.ftpPath.slice(0, 512)} : {}),
          ...(typeof rec.imdbId === 'string' ? {imdbId: rec.imdbId.slice(0, 32)} : {}),
          progressPercent: progressRaw,
          completed: Boolean(rec.completed) || progressRaw >= 90,
          lastWatchedAt,
        };
      }
    }

    const sanitized: WatchVaultPayload = {
      schemaVersion: 2,
      updatedAt: Date.now(),
      watchedFiles: sanitizedWatchedFiles,
      catalog: Array.isArray(body.catalog) ? body.catalog.slice(0, 400) : [],
      events: Array.isArray(body.events) ? body.events.slice(-400) : [],
      likedIds: Array.isArray(body.likedIds)
        ? body.likedIds.filter((x): x is string => typeof x === 'string').slice(0, 400)
        : [],
      dislikedIds: Array.isArray(body.dislikedIds)
        ? body.dislikedIds.filter((x): x is string => typeof x === 'string').slice(0, 400)
        : [],
      myListIds: Array.isArray(body.myListIds)
        ? body.myListIds.filter((x): x is string => typeof x === 'string').slice(0, 400)
        : [],
      imdbLikedItems: Array.isArray(body.imdbLikedItems) ? body.imdbLikedItems.slice(0, 200) : [],
      imdbDislikedItems: Array.isArray(body.imdbDislikedItems)
        ? body.imdbDislikedItems.slice(0, 200)
        : [],
      imdbWatchedItems: Array.isArray(body.imdbWatchedItems)
        ? body.imdbWatchedItems.slice(0, 200)
        : [],
    };

    try {
      atomicWriteJson('watch-vault.json', sanitized);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        updatedAt: sanitized.updatedAt,
        watchedFileCount: Object.keys(sanitized.watchedFiles).length,
      });
    } catch {
      res.status(500).json({error: 'Could not persist watch history on disk.'});
    }
  });

  // Cached live IMDb discovery feed (trending, upcoming, top rated, genres)
  app.get('/api/imdb/feed', async (_req: Request, res: Response) => {
    const now = Date.now();
    if (cachedImdbFeed && cachedImdbFeed.expiresAt > now) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(cachedImdbFeed.data);
      return;
    }

    const currentYear = new Date().getFullYear();
    const [
      trendingMovies,
      trendingSeries,
      yearMovies,
      nextYearMovies,
      yearSeries,
      ratedMoviesRaw,
      ratedSeriesRaw,
      action,
      sciFi,
      thriller,
      drama,
    ] = await Promise.all([
      fetchCinemetaList('catalog/movie/top.json', 'Movie'),
      fetchCinemetaList('catalog/series/top.json', 'Series'),
      fetchCinemetaList(`catalog/movie/year/genre=${currentYear}.json`, 'Movie'),
      fetchCinemetaList(`catalog/movie/year/genre=${currentYear + 1}.json`, 'Movie'),
      fetchCinemetaList(`catalog/series/year/genre=${currentYear}.json`, 'Series'),
      fetchCinemetaList('catalog/movie/imdbRating.json', 'Movie'),
      fetchCinemetaList('catalog/series/imdbRating.json', 'Series'),
      fetchCinemetaList('catalog/movie/top/genre=Action.json', 'Movie'),
      fetchCinemetaList('catalog/movie/top/genre=Sci-Fi.json', 'Movie'),
      fetchCinemetaList('catalog/movie/top/genre=Thriller.json', 'Movie'),
      fetchCinemetaList('catalog/movie/top/genre=Drama.json', 'Movie'),
    ]);

    const todayIso = new Date().toISOString().slice(0, 10);
    const sortUpcoming = (items: ImdbEntry[]) =>
      dedupeImdb(items).sort((a, b) => {
        const aFuture = a.released && a.released.slice(0, 10) >= todayIso ? 1 : 0;
        const bFuture = b.released && b.released.slice(0, 10) >= todayIso ? 1 : 0;
        if (aFuture !== bFuture) return bFuture - aFuture;
        const aDate = a.released ? a.released.slice(0, 10) : '';
        const bDate = b.released ? b.released.slice(0, 10) : '';
        if (aDate && bDate && aDate !== bDate) return bDate.localeCompare(aDate);
        const aUnrated = a.imdbRating === null ? 1 : 0;
        const bUnrated = b.imdbRating === null ? 1 : 0;
        if (aUnrated !== bUnrated) return bUnrated - aUnrated;
        return (b.year ?? 0) - (a.year ?? 0);
      });

    const upcomingMovies = sortUpcoming([...nextYearMovies, ...yearMovies]).slice(0, 24);
    const upcomingSeries = sortUpcoming(yearSeries).slice(0, 24);

    const topRatedMovies = dedupeImdb([...ratedMoviesRaw, ...trendingMovies, ...action, ...sciFi, ...drama])
      .filter((item) => typeof item.imdbRating === 'number' && item.imdbRating >= 6.8)
      .sort((a, b) => (b.imdbRating ?? 0) - (a.imdbRating ?? 0))
      .slice(0, 20);

    const topRatedSeries = dedupeImdb([...ratedSeriesRaw, ...trendingSeries])
      .filter((item) => typeof item.imdbRating === 'number' && item.imdbRating >= 6.8)
      .sort((a, b) => (b.imdbRating ?? 0) - (a.imdbRating ?? 0))
      .slice(0, 20);

    const heroItems = dedupeImdb([...trendingMovies, ...topRatedMovies, ...upcomingMovies, ...trendingSeries])
      .filter((item) => Boolean(item.backdropUrl) && item.synopsis.length > 40)
      .slice(0, 6);

    const feed: ImdbFeedResponse = {
      updatedAt: now,
      heroItems,
      trendingMovies: trendingMovies.slice(0, 24),
      trendingSeries: trendingSeries.slice(0, 24),
      upcomingMovies,
      upcomingSeries,
      topRatedMovies,
      topRatedSeries,
      action: action.slice(0, 20),
      sciFi: sciFi.slice(0, 20),
      thriller: thriller.slice(0, 20),
      drama: drama.slice(0, 20),
    };

    if (feed.trendingMovies.length > 0 || feed.upcomingMovies.length > 0 || feed.topRatedMovies.length > 0) {
      cachedImdbFeed = {data: feed, expiresAt: now + IMDB_CACHE_TTL_MS};
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(feed);
  });

  // Live IMDb autocomplete suggestions (proxies public IMDb suggestion JSON)
  const imdbDescCache = new Map<
    string,
    {
      expiresAt: number;
      data: {
        imdbId: string;
        description: string | null;
        imdbRating: number | null;
        runtime: string | null;
        genres: string[];
        releaseInfo: string | null;
        backdropUrl: string | null;
        posterUrl: string | null;
      };
    }
  >();

  app.get('/api/imdb/description', async (req: Request, res: Response) => {
    const rawId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!/^tt\d{5,12}$/.test(rawId)) {
      res.status(400).json({error: 'Invalid IMDb ID.'});
      return;
    }
    const rawKind = typeof req.query.kind === 'string' ? req.query.kind.toLowerCase() : '';
    const primaryType: 'movie' | 'series' = rawKind === 'series' ? 'series' : 'movie';
    const fallbackType: 'movie' | 'series' = primaryType === 'series' ? 'movie' : 'series';

    const cached = imdbDescCache.get(rawId);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json(cached.data);
      return;
    }

    const fetchMeta = async (type: 'movie' | 'series') => {
      try {
        const json = (await fetchJsonWithTimeout(
          `https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(rawId)}.json`,
          {},
          6500,
        )) as {
          meta?: {
            description?: string;
            imdbRating?: string | number;
            runtime?: string;
            genres?: string[];
            releaseInfo?: string;
            background?: string;
            poster?: string;
          };
        };
        return json?.meta ?? null;
      } catch {
        return null;
      }
    };

    let meta = await fetchMeta(primaryType);
    if (!meta || !meta.description) {
      const alt = await fetchMeta(fallbackType);
      if (alt?.description) meta = alt;
      else if (!meta && alt) meta = alt;
    }

    const ratingNum =
      typeof meta?.imdbRating === 'number'
        ? meta.imdbRating
        : typeof meta?.imdbRating === 'string'
          ? Number.parseFloat(meta.imdbRating)
          : NaN;

    const payload = {
      imdbId: rawId,
      description:
        typeof meta?.description === 'string' && meta.description.trim()
          ? meta.description.trim()
          : null,
      imdbRating: Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum : null,
      runtime: typeof meta?.runtime === 'string' && meta.runtime.trim() ? meta.runtime.trim() : null,
      genres: Array.isArray(meta?.genres)
        ? meta.genres.filter((g): g is string => typeof g === 'string' && g.trim().length > 0).slice(0, 4)
        : [],
      releaseInfo:
        typeof meta?.releaseInfo === 'string' && meta.releaseInfo.trim()
          ? meta.releaseInfo.trim()
          : null,
      backdropUrl: typeof meta?.background === 'string' ? meta.background : null,
      posterUrl: typeof meta?.poster === 'string' ? meta.poster : null,
    };

    if (payload.description || payload.imdbRating !== null) {
      imdbDescCache.set(rawId, {data: payload, expiresAt: Date.now() + 6 * 60 * 60 * 1000});
    }

    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(payload);
  });

  app.get('/api/imdb/suggest', async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQuery.length < 2 || rawQuery.length > 80) {
      res.json({query: rawQuery, suggestions: []});
      return;
    }

    const cleaned = rawQuery
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .trim()
      .replace(/\s+/g, '_');

    if (!cleaned) {
      res.json({query: rawQuery, suggestions: []});
      return;
    }

    const bucket = cleaned[0];
    const url = `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(bucket)}/${encodeURIComponent(
      cleaned,
    )}.json`;

    const data = (await fetchJsonWithTimeout(
      url,
      {'User-Agent': 'Framevault/1.0', Accept: 'application/json'},
      5000,
    )) as {
      d?: Array<{
        id?: string;
        l?: string;
        q?: string;
        qid?: string;
        y?: number;
        s?: string;
        i?: {imageUrl?: string};
      }>;
    } | null;

    const suggestions: ImdbEntry[] = [];
    for (const row of data?.d ?? []) {
      const imdbId = typeof row.id === 'string' ? row.id.trim() : '';
      const title = typeof row.l === 'string' ? row.l.trim() : '';
      const qid = typeof row.qid === 'string' ? row.qid.toLowerCase() : '';
      if (!/^tt\d+$/.test(imdbId) || !title) continue;
      if (qid && !['movie', 'feature', 'tvseries', 'tvminiseries', 'tvmovie', 'tvspecial'].includes(qid)) {
        continue;
      }

      const kind: 'Movie' | 'Series' = qid.includes('series') ? 'Series' : 'Movie';
      const posterUrl = sanitizeImageUrl(row.i?.imageUrl);
      suggestions.push({
        imdbId,
        title,
        kind,
        year: typeof row.y === 'number' && Number.isFinite(row.y) ? row.y : null,
        releaseInfo: typeof row.y === 'number' ? String(row.y) : '',
        released: null,
        imdbRating: null,
        runtime: null,
        genres: row.q ? [row.q] : [],
        synopsis: typeof row.s === 'string' ? row.s : '',
        posterUrl,
        backdropUrl: null,
      });
      if (suggestions.length >= 8) break;
    }

    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({query: rawQuery, suggestions});
  });

  // Cached live Rotten Tomatoes Tomatometer lookup (strictly fixed host, pure string parsing)
  const rtCache = new Map<
    string,
    {
      data: {
        found: boolean;
        score: number | null;
        certified: boolean;
        sentiment: 'POSITIVE' | 'NEGATIVE' | null;
        url: string | null;
        releaseYear: number | null;
      };
      expiresAt: number;
    }
  >();
  const RT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

  async function lookupRottenTomatoes(title: string, year?: number | null) {
    const cleanTitle = title.trim();
    const cacheKey = `${cleanTitle.toLowerCase()}|${year ?? ''}`;
    const now = Date.now();
    const hit = rtCache.get(cacheKey);
    if (hit && hit.expiresAt > now) return hit.data;

    const empty: RottenTomatoesScore = {
      found: false,
      score: null,
      certified: false,
      sentiment: null,
      url: null,
      releaseYear: null,
    };

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const upstream = await fetch(
        `https://www.rottentomatoes.com/search?search=${encodeURIComponent(cleanTitle)}`,
        {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; Framevault/1.0)',
            Accept: 'text/html',
          },
        },
      ).finally(() => clearTimeout(timer));

      if (!upstream.ok) {
        rtCache.set(cacheKey, {data: empty, expiresAt: now + 30 * 60 * 1000});
        return empty;
      }

      const html = (await upstream.text()).slice(0, 400_000);
      const rowMatches = Array.from(
        html.matchAll(/<search-page-media-row\b([^>]*)>([\s\S]*?)<\/search-page-media-row>/gi),
      );

      const normTarget = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      let bestScore = -1;
      let best: RottenTomatoesScore = empty;

      for (const m of rowMatches.slice(0, 12)) {
        const attrs = m[1] || '';
        const inner = m[2] || '';

        const scoreMatch = attrs.match(/tomatometer-score="(\d{1,3})"/i);
        const yearMatch = attrs.match(/(?:release-year|start-year)="(\d{4})"/i);
        const certifiedMatch = attrs.match(/tomatometer-is-certified="(true|false)"/i);
        const sentimentMatch = attrs.match(/tomatometer-sentiment="(POSITIVE|NEGATIVE)"/i);
        const hrefMatch = inner.match(/href="(https:\/\/www\.rottentomatoes\.com\/(?:m|tv)\/[^"]+)"/i);
        const nameMatch = inner.match(/slot="title"[^>]*>([\s\S]*?)<\/a>/i);

        const rowTitle = (nameMatch?.[1] || '')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&quot;/g, '"')
          .trim();
        const normRow = rowTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const rowYear = yearMatch ? Number(yearMatch[1]) : null;
        const scoreNum = scoreMatch ? Number(scoreMatch[1]) : null;

        let matchRank = 0;
        if (normRow === normTarget) matchRank += 100;
        else if (normRow.startsWith(normTarget) || normTarget.startsWith(normRow)) matchRank += 45;
        else continue;

        if (year && rowYear) {
          if (rowYear === year) matchRank += 60;
          else if (Math.abs(rowYear - year) === 1) matchRank += 25;
          else matchRank -= 20;
        }
        if (typeof scoreNum === 'number' && scoreNum >= 0 && scoreNum <= 100) matchRank += 15;

        if (matchRank > bestScore) {
          bestScore = matchRank;
          best = {
            found: true,
            score:
              typeof scoreNum === 'number' && scoreNum >= 0 && scoreNum <= 100 ? scoreNum : null,
            certified: certifiedMatch?.[1] === 'true',
            sentiment:
              sentimentMatch?.[1] === 'POSITIVE'
                ? 'POSITIVE'
                : sentimentMatch?.[1] === 'NEGATIVE'
                  ? 'NEGATIVE'
                  : null,
            url: hrefMatch ? hrefMatch[1] : null,
            releaseYear: rowYear,
          };
        }
      }

      if (rtCache.size > 500) {
        const oldestKey = rtCache.keys().next().value;
        if (oldestKey) rtCache.delete(oldestKey);
      }
      rtCache.set(cacheKey, {
        data: best,
        expiresAt: now + (best.found ? RT_CACHE_TTL_MS : 60 * 60 * 1000),
      });
      return best;
    } catch {
      rtCache.set(cacheKey, {data: empty, expiresAt: now + 15 * 60 * 1000});
      return empty;
    }
  }

  const STREAMING_CACHE_TTL_MS = 10 * 60 * 1000;
  const streamingCache = new Map<string, {data: StreamingTrendingResponse; expiresAt: number}>();

  interface JustWatchEdge {
    node?: {
      id?: string;
      objectType?: string;
      content?: {
        title?: string;
        originalReleaseYear?: number | null;
        runtime?: number | null;
        shortDescription?: string | null;
        externalIds?: {imdbId?: string | null} | null;
        genres?: Array<{translation?: string | null}> | null;
        posterUrl?: string | null;
        backdrops?: Array<{backdropUrl?: string | null}> | null;
        scoring?: {imdbScore?: number | null; tomatoMeter?: number | null} | null;
      } | null;
    } | null;
  }

  async function fetchJustWatchTrending(
    country: string,
    pkgShortName: 'nfx' | 'amp' | 'dnp' | 'hlu',
    first = 18,
  ): Promise<ImdbEntry[]> {
    const query = `
      query GetTrending($country: Country!, $first: Int!, $packages: [String!]) {
        popularTitles(
          country: $country,
          first: $first,
          filter: { packages: $packages, monetizationTypes: [FLATRATE], objectTypes: [MOVIE, SHOW] },
          sortBy: TRENDING,
          sortRandomSeed: 0
        ) {
          edges {
            node {
              id
              objectType
              content(country: $country, language: "en") {
                title
                originalReleaseYear
                runtime
                shortDescription
                externalIds { imdbId }
                genres { translation(language: "en") }
                posterUrl(profile: S592, format: JPG)
                backdrops(profile: S1440, format: JPG) { backdropUrl }
                scoring { imdbScore tomatoMeter }
              }
            }
          }
        }
      }
    `;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch('https://apis.justwatch.com/graphql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Framevault/1.0',
          Accept: 'application/json',
        },
        body: JSON.stringify({query, variables: {country, first, packages: [pkgShortName]}}),
        signal: controller.signal,
      });
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        data?: {popularTitles?: {edges?: JustWatchEdge[]}};
      };
      const edges = Array.isArray(json?.data?.popularTitles?.edges)
        ? json.data!.popularTitles!.edges!
        : [];

      const seen = new Set<string>();
      const out: ImdbEntry[] = [];
      for (const edge of edges) {
        const node = edge?.node;
        const c = node?.content;
        const title = typeof c?.title === 'string' ? c.title.trim() : '';
        if (!title) continue;
        const imdbIdRaw = typeof c?.externalIds?.imdbId === 'string' ? c.externalIds.imdbId.trim() : '';
        const id = imdbIdRaw || `jw-${node?.id || out.length}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const posterPath = typeof c?.posterUrl === 'string' && c.posterUrl.startsWith('/') ? c.posterUrl : null;
        const backdropPath =
          typeof c?.backdrops?.[0]?.backdropUrl === 'string' &&
          c.backdrops[0].backdropUrl.startsWith('/')
            ? c.backdrops[0].backdropUrl
            : null;
        const tomato =
          typeof c?.scoring?.tomatoMeter === 'number' && Number.isFinite(c.scoring.tomatoMeter)
            ? Math.max(0, Math.min(100, Math.round(c.scoring.tomatoMeter)))
            : null;
        const imdbRating =
          typeof c?.scoring?.imdbScore === 'number' && Number.isFinite(c.scoring.imdbScore)
            ? Number(c.scoring.imdbScore.toFixed(1))
            : null;
        const year =
          typeof c?.originalReleaseYear === 'number' && Number.isFinite(c.originalReleaseYear)
            ? c.originalReleaseYear
            : null;
        const runtime =
          typeof c?.runtime === 'number' && c.runtime > 0 ? `${Math.round(c.runtime)} min` : null;
        const genres = Array.isArray(c?.genres)
          ? c!
              .genres!.map((g) => (typeof g?.translation === 'string' ? g.translation.trim() : ''))
              .filter(Boolean)
              .slice(0, 4)
          : [];

        out.push({
          imdbId: id,
          title,
          kind: node?.objectType === 'SHOW' ? 'Series' : 'Movie',
          year,
          releaseInfo: year ? String(year) : '',
          released: null,
          imdbRating,
          rtScore:
            tomato !== null
              ? {
                  found: true,
                  score: tomato,
                  certified: tomato >= 75,
                  sentiment: tomato >= 60 ? 'POSITIVE' : 'NEGATIVE',
                  url: null,
                  releaseYear: year,
                }
              : null,
          runtime,
          genres,
          synopsis: typeof c?.shortDescription === 'string' ? c.shortDescription.trim() : '',
          posterUrl: posterPath ? `https://images.justwatch.com${posterPath}` : null,
          backdropUrl: backdropPath ? `https://images.justwatch.com${backdropPath}` : null,
        });
      }
      return out;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadStreamingCharts(
    country: string,
    forceRefresh: boolean,
  ): Promise<StreamingTrendingResponse> {
    const now = Date.now();
    const cached = streamingCache.get(country);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return cached.data;
    }

    const [netflix, disney, hulu, prime] = await Promise.all([
      fetchJustWatchTrending(country, 'nfx', 18),
      fetchJustWatchTrending(country, 'dnp', 18),
      fetchJustWatchTrending(country, 'hlu', 18),
      fetchJustWatchTrending(country, 'amp', 18),
    ]);

    const payload: StreamingTrendingResponse = {
      updatedAt: now,
      country,
      netflix,
      disney,
      hulu,
      prime,
    };

    if (netflix.length > 0 || disney.length > 0 || hulu.length > 0 || prime.length > 0) {
      streamingCache.set(country, {data: payload, expiresAt: now + STREAMING_CACHE_TTL_MS});
    }

    return payload;
  }

  function sanitizeImdbSignalList(raw: unknown, limit = 120): ImdbEntry[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: ImdbEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Partial<ImdbEntry>;
      if (typeof e.imdbId !== 'string' || !e.imdbId || seen.has(e.imdbId)) continue;
      if (typeof e.title !== 'string' || !e.title) continue;
      seen.add(e.imdbId);
      out.push({
        imdbId: e.imdbId.slice(0, 32),
        title: e.title.slice(0, 200),
        kind: e.kind === 'Series' ? 'Series' : 'Movie',
        year: typeof e.year === 'number' && Number.isFinite(e.year) ? e.year : null,
        releaseInfo: typeof e.releaseInfo === 'string' ? e.releaseInfo.slice(0, 32) : '',
        released: typeof e.released === 'string' ? e.released.slice(0, 32) : null,
        imdbRating:
          typeof e.imdbRating === 'number' && Number.isFinite(e.imdbRating) ? e.imdbRating : null,
        rtScore: e.rtScore && typeof e.rtScore === 'object' ? e.rtScore : null,
        runtime: typeof e.runtime === 'string' ? e.runtime.slice(0, 32) : null,
        genres: Array.isArray(e.genres)
          ? e.genres.filter((g): g is string => typeof g === 'string').slice(0, 8)
          : [],
        synopsis: typeof e.synopsis === 'string' ? e.synopsis.slice(0, 600) : '',
        posterUrl: typeof e.posterUrl === 'string' ? e.posterUrl.slice(0, 512) : null,
        backdropUrl: typeof e.backdropUrl === 'string' ? e.backdropUrl.slice(0, 512) : null,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function mergeImdbSignalLists(a: ImdbEntry[], b: ImdbEntry[]): ImdbEntry[] {
    const seen = new Set<string>();
    const out: ImdbEntry[] = [];
    for (const item of [...a, ...b]) {
      if (!item?.imdbId || seen.has(item.imdbId)) continue;
      seen.add(item.imdbId);
      out.push(item);
    }
    return out;
  }

  app.get('/api/streaming/trending', async (req: Request, res: Response) => {
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : 'US';
    const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'US';
    const forceRefresh = req.query.refresh === '1';
    const payload = await loadStreamingCharts(country, forceRefresh);
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  // Backend Taste Profile & Personalization Engine (never exposes raw profile weights to the UI)
  app.post('/api/recommendations', async (req: Request, res: Response) => {
    const rawCountry = typeof req.body?.country === 'string' ? req.body.country.trim().toUpperCase() : 'US';
    const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'US';
    const bodySignals = (req.body?.signals && typeof req.body.signals === 'object'
      ? req.body.signals
      : {}) as {
      likedItems?: unknown;
      dislikedItems?: unknown;
      savedItems?: unknown;
      watchedItems?: unknown;
    };

    let likedItems = sanitizeImdbSignalList(bodySignals.likedItems);
    let dislikedItems = sanitizeImdbSignalList(bodySignals.dislikedItems);
    let savedItems = sanitizeImdbSignalList(bodySignals.savedItems);
    let watchedItems = sanitizeImdbSignalList(bodySignals.watchedItems);

    // Only read persisted Watch Vault when the caller presents a valid unlocked Bearer token
    if (verifyVaultBearerToken(req.headers.authorization)) {
      const vault = readWatchVault();
      const vaultSavedIds = new Set(vault.myListIds);
      const vaultSavedEntries: ImdbEntry[] = vault.catalog
        .filter((item) => vaultSavedIds.has(item.id) && item.imdbId)
        .map((item) => ({
          imdbId: item.imdbId!,
          title: item.title,
          kind: item.kind,
          year: item.year ?? null,
          releaseInfo: item.year ? String(item.year) : '',
          released: null,
          imdbRating: item.imdbRating ?? null,
          runtime: item.runtime || null,
          genres: item.genre
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean),
          synopsis: item.synopsis || '',
          posterUrl: item.posterUrl ?? null,
          backdropUrl: item.backdropUrl ?? null,
        }));

      likedItems = mergeImdbSignalLists(likedItems, sanitizeImdbSignalList(vault.imdbLikedItems));
      dislikedItems = mergeImdbSignalLists(
        dislikedItems,
        sanitizeImdbSignalList(vault.imdbDislikedItems),
      );
      watchedItems = mergeImdbSignalLists(
        watchedItems,
        sanitizeImdbSignalList(vault.imdbWatchedItems),
      );
      savedItems = mergeImdbSignalLists(savedItems, vaultSavedEntries);
    }

    const charts = await loadStreamingCharts(country, false);
    const pool = mergeImdbSignalLists(
      [...charts.netflix, ...charts.disney, ...charts.hulu, ...charts.prime],
      savedItems,
    );
    const dislikedIds = new Set(dislikedItems.map((i) => i.imdbId));
    const profile = buildImdbPreferenceProfile(likedItems, savedItems, dislikedItems, watchedItems);
    const pickedForYou =
      profile.signalCount > 0 ? rankImdbItemsForHome(pool, dislikedIds, profile).slice(0, 20) : [];
    const similarItems = profile.lastLikedTitle
      ? findSimilarImdbTitles(profile.lastLikedTitle, pool, dislikedIds, 16)
      : [];

    const response: BackendRecommendationsResponse = {
      updatedAt: Date.now(),
      country,
      signalCount: profile.signalCount,
      pickedForYou,
      becauseYouLiked:
        profile.lastLikedTitle && similarItems.length > 0
          ? {
              anchorTitle: profile.lastLikedTitle.title,
              items: similarItems,
            }
          : null,
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json(response);
  });

  app.get('/api/rotten-tomatoes/score', async (req: Request, res: Response) => {
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const yearRaw = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
    const year = Number.isFinite(yearRaw) && yearRaw > 1900 ? yearRaw : null;
    if (!title || title.length > 140) {
      res.status(400).json({error: 'Enter a valid title.'});
      return;
    }
    const result = await lookupRottenTomatoes(title, year);
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.json(result);
  });

  app.post('/api/rotten-tomatoes/batch', async (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 16) : [];
    const scores: Record<string, Awaited<ReturnType<typeof lookupRottenTomatoes>>> = {};

    // Gentle concurrency of 4
    let cursor = 0;
    const worker = async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        const entry = items[idx];
        const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
        const title = typeof entry?.title === 'string' ? entry.title.trim() : '';
        const year =
          typeof entry?.year === 'number' && Number.isFinite(entry.year) ? entry.year : null;
        if (!id || !title) continue;
        scores[id] = await lookupRottenTomatoes(title, year);
      }
    };

    await Promise.all([worker(), worker(), worker(), worker()]);
    res.json({scores});
  });

  // Multi-source ENGLISH-ONLY subtitle search (OpenSubtitles v3, YIFY Subtitles, OpenSubtitles API, SubDL)
  // plus direct English lookup portals
  app.post('/api/subtitles/search', async (req: Request, res: Response) => {
    const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const kind: 'Movie' | 'Series' = req.body?.kind === 'Series' ? 'Series' : 'Movie';
    const year = typeof req.body?.year === 'number' ? req.body.year : undefined;
    const season = typeof req.body?.season === 'number' ? req.body.season : undefined;
    const episode = typeof req.body?.episode === 'number' ? req.body.episode : undefined;

    if (!rawTitle) {
      res.status(400).json({error: 'Enter a movie or show title to search subtitles.'});
      return;
    }

    const [osv3, yify, osApi, subdl] = await Promise.all([
      searchOpenSubtitlesV3(rawTitle, kind, year, season, episode),
      searchYifyEnglishSubtitles(rawTitle, kind, year),
      searchOpenSubtitlesRestApi(rawTitle, year),
      searchSubdlApi(rawTitle, year),
    ]);

    const combined = [...osv3, ...yify, ...osApi, ...subdl].filter((s) => s.langCode === 'en');
    const encoded = encodeURIComponent(rawTitle);
    const portals = [
      {
        name: 'OpenSubtitles (EN)',
        url: `https://www.opensubtitles.org/en/search2/sublanguageid-eng/moviename-${encoded}`,
      },
      {
        name: 'SubDL (EN)',
        url: `https://subdl.com/search/${encoded}`,
      },
      {
        name: 'YIFY Subtitles (EN)',
        url: `https://yifysubtitles.ch/search?q=${encoded}`,
      },
      {
        name: 'Podnapisi (EN)',
        url: `https://www.podnapisi.net/subtitles/search/?keywords=${encoded}&language=en`,
      },
      {
        name: 'Subsource (EN)',
        url: `https://subsource.net/search/${encoded}`,
      },
    ];

    res.json({
      query: rawTitle,
      language: 'English',
      results: combined,
      portals,
    });
  });

  // Fetch authentic IMDb/Cinemeta seasons and episode list for any Series (zero API keys)
  app.get('/api/series/episodes', async (req: Request, res: Response) => {
    const rawImdbId = typeof req.query.imdbId === 'string' ? req.query.imdbId.trim() : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const rawYear = typeof req.query.year === 'string' ? Number.parseInt(req.query.year, 10) : NaN;

    try {
      let imdbId = /^tt\d{5,12}$/.test(rawImdbId) ? rawImdbId : '';
      if (!imdbId && rawTitle) {
        const searchData = (await fetchJsonWithTimeout(
          `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(rawTitle)}.json`,
        )) as {metas?: Array<{id?: string; name?: string; releaseInfo?: string}>} | null;
        const metas = searchData?.metas ?? [];
        const match =
          (!Number.isNaN(rawYear)
            ? metas.find((m) => (m.releaseInfo || '').includes(String(rawYear)))
            : undefined) ?? metas[0];
        if (match?.id && /^tt\d{5,12}$/.test(match.id)) {
          imdbId = match.id;
        }
      }

      if (!imdbId) {
        res.json({imdbId: null, seasons: []});
        return;
      }

      const data = (await fetchJsonWithTimeout(
        `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(imdbId)}.json`,
      )) as {
        meta?: {
          name?: string;
          description?: string;
          videos?: Array<{
            season?: number;
            number?: number;
            episode?: number;
            name?: string;
            title?: string;
            overview?: string;
            description?: string;
            thumbnail?: string;
            released?: string;
            firstAired?: string;
          }>;
        };
      } | null;

      const rawVideos = Array.isArray(data?.meta?.videos) ? data.meta.videos : [];
      const hasRegularSeasons = rawVideos.some((v) => (v.season ?? 0) >= 1);
      const filtered = hasRegularSeasons
        ? rawVideos.filter((v) => (v.season ?? 0) >= 1)
        : rawVideos;

      const bySeason = new Map<
        number,
        Array<{
          season: number;
          episode: number;
          title: string;
          description: string;
          thumbnail: string | null;
          released: string | null;
        }>
      >();

      for (const v of filtered) {
        const s = typeof v.season === 'number' ? v.season : 1;
        const e = typeof v.episode === 'number' ? v.episode : typeof v.number === 'number' ? v.number : 1;
        const list = bySeason.get(s) ?? [];
        list.push({
          season: s,
          episode: e,
          title: (v.name || v.title || `Episode ${e}`).trim(),
          description: (v.overview || v.description || '').trim(),
          thumbnail: v.thumbnail || null,
          released: v.released || v.firstAired || null,
        });
        bySeason.set(s, list);
      }

      const seasons = Array.from(bySeason.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([season, episodes]) => ({
          season,
          episodes: episodes.sort((a, b) => a.episode - b.episode),
        }));

      res.json({
        imdbId,
        seriesTitle: data?.meta?.name || rawTitle || null,
        description: data?.meta?.description || null,
        seasons,
      });
    } catch {
      res.json({imdbId: null, seasons: []});
    }
  });

  // Safe allowlisted subtitle proxy that converts .srt → WebVTT on the fly
  app.get('/api/subtitles/vtt', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).send('Missing subtitle URL.');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).send('Invalid subtitle URL.');
      return;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      res.status(400).send('Unsupported URL protocol.');
      return;
    }

    const isAllowlisted = isAllowedSubtitleHost(parsed.hostname);
    if (!isAllowlisted) {
      // Allow private/BDIX subtitle URLs only when user explicitly runs locally with ALLOW_LAN_INDEX=true
      try {
        await resolveAllowedHost(parsed.hostname, ALLOW_LAN_INDEX);
        if (!ALLOW_LAN_INDEX) {
          res.status(403).send('Subtitle host is not in the allowed subtitle list.');
          return;
        }
      } catch {
        res.status(403).send('Subtitle host cannot be fetched from this server.');
        return;
      }
    } else {
      try {
        await resolveAllowedHost(parsed.hostname, false);
      } catch {
        res.status(403).send('Subtitle host resolved to a restricted address.');
        return;
      }
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: {'User-Agent': 'Framevault/1.0'},
      }).finally(() => clearTimeout(timer));

      if (!upstream.ok) {
        res.status(502).send('Could not download subtitle file.');
        return;
      }
      const len = Number(upstream.headers.get('content-length') || 0);
      if (len > MAX_SUBTITLE_BYTES) {
        res.status(413).send('Subtitle file too large.');
        return;
      }
      const text = (await upstream.text()).slice(0, MAX_SUBTITLE_BYTES);
      const vtt = srtToVtt(text);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(vtt);
    } catch {
      res.status(502).send('Failed to retrieve subtitle.');
    }
  });

  // Unified automatic search across connected raw FTP session and HTTP FTP servers (DhakaFlix .7/.12/.14, fs.ebox.live)
  app.post('/api/ftp/search', async (req: Request, res: Response) => {
    cleanupExpiredSessions();
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const requestedYear =
      typeof req.body?.year === 'number' && Number.isFinite(req.body.year) ? req.body.year : null;
    const requestedKind: 'Movie' | 'Series' | null =
      req.body?.kind === 'Series' ? 'Series' : req.body?.kind === 'Movie' ? 'Movie' : null;
    if (!rawQuery || rawQuery.length < 2) {
      res.status(400).json({error: 'Type at least 2 characters to search your FTP servers.'});
      return;
    }

    const needle: string = rawQuery.toLowerCase();
    const tokens: string[] = needle
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((t: string) => t.length > 0);
    const matchesQuery = (text: string) => {
      if (tokens.length === 0) return false;
      const lower = text.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ');
      return tokens.every((tok: string) => lower.includes(tok));
    };

    const scoreHit = (hit: {
      title: string;
      name: string;
      year: number | null;
      quality: string | null;
      ext: string;
      subtitlePath?: string;
      subtitleUrl?: string;
    }): number => {
      let score = 0;
      const normTitle = hit.title.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').trim();
      const normQuery = tokens.join(' ');
      if (normTitle === normQuery) score += 100;
      else if (normTitle.startsWith(normQuery)) score += 60;
      else if (normTitle.includes(normQuery)) score += 35;

      if (requestedYear && hit.year === requestedYear) score += 50;
      const q = (hit.quality || '').toUpperCase();
      if (q === '2160P' || q === '4K') score += 18;
      else if (q === '1080P') score += 22;
      else if (q === '720P') score += 14;
      else if (q === '480P') score += 6;

      if (hit.ext === '.mp4' || hit.ext === '.webm' || hit.ext === '.m4v') score += 16;
      if (hit.subtitlePath || hit.subtitleUrl) score += 10;
      // Slight penalty for samples or trailers
      if (/\b(sample|trailer|teaser|preview)\b/i.test(hit.name)) score -= 80;
      return score;
    };

    const isFolderWorthScanning = (folderName: string): boolean => {
      if (matchesQuery(folderName)) return true;
      if (requestedYear && folderName.includes(String(requestedYear))) return true;
      if (/\b(19[5-9]\d|20[0-3]\d)\b/.test(folderName)) return true;
      if (/^[a-z0-9#]\s*-\s*[a-z0-9]$/i.test(folderName.trim())) return true;
      return /movie|series|tv|film|english|hindi|bangla|animation|anime|hollywood|bollywood|1080|720|4k|hd|dual|web|season/i.test(
        folderName,
      );
    };

    const hits: Array<{
      id: string;
      source: string;
      sourceType: 'raw-ftp' | 'http-portal';
      title: string;
      name: string;
      kind: 'Movie' | 'Series';
      year: number | null;
      quality: string | null;
      url?: string;
      streamUrl?: string;
      ftpPath?: string;
      subtitlePath?: string;
      subtitleUrl?: string;
      size?: number;
      ext: string;
      score: number;
    }> = [];

    const portalStatus: Array<{source: string; status: string; count: number}> = [];

    // 1. Search active raw FTP session (bounded BFS up to depth 3, max 18 folders)
    const sessionToken = typeof req.body?.token === 'string' ? req.body.token : '';
    const session = sessionToken ? sessions.get(sessionToken) : undefined;
    if (session) {
      let rawCount = 0;
      const client = await openFtpClient(session).catch(() => null);
      if (client) {
        try {
          const queue: Array<{dir: string; depth: number; priority: number}> = [
            {dir: '/', depth: 0, priority: 1},
          ];
          const visited = new Set<string>(['/']);
          let scannedFolders = 0;

          while (queue.length > 0 && scannedFolders < 18 && hits.length < 60) {
            queue.sort((a, b) => b.priority - a.priority);
            const {dir, depth} = queue.shift()!;
            scannedFolders += 1;
            const listing = await listDirectoryEntries(client, dir).catch(() => ({
              folders: [],
              files: [],
            }));

            for (const file of listing.files) {
              if (file.isVideo && matchesQuery(file.name)) {
                rawCount += 1;
                const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' ').trim();
                const ext = path.posix.extname(file.name).toLowerCase();
                const yearMatch = file.name.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
                const qualityMatch = file.name.match(/\b(2160p|4K|1080p|720p|480p)\b/i);
                const hitBase = {
                  id: `raw-${session.host}-${file.path}`,
                  source: session.host,
                  sourceType: 'raw-ftp' as const,
                  title: cleanName || file.name,
                  name: file.name,
                  kind: (/\b(S\d{1,2}E\d{1,2}|Season\s*\d{1,2})\b/i.test(file.name)
                    ? 'Series'
                    : 'Movie') as 'Movie' | 'Series',
                  year: yearMatch ? Number(yearMatch[1]) : null,
                  quality: qualityMatch ? qualityMatch[1].toUpperCase() : null,
                  streamUrl: `/api/ftp/stream?token=${encodeURIComponent(
                    session.token,
                  )}&path=${encodeURIComponent(file.path)}`,
                  ftpPath: file.path,
                  subtitlePath: file.subtitlePath,
                  size: file.size,
                  ext,
                };
                hits.push({...hitBase, score: scoreHit(hitBase)});
              }
            }

            if (depth < 3) {
              for (const folder of listing.folders) {
                if (visited.has(folder.path)) continue;
                if (isFolderWorthScanning(folder.name)) {
                  visited.add(folder.path);
                  const priority = matchesQuery(folder.name)
                    ? 10
                    : requestedYear && folder.name.includes(String(requestedYear))
                      ? 6
                      : 2;
                  queue.push({dir: folder.path, depth: depth + 1, priority});
                }
              }
            }
          }
          portalStatus.push({source: session.host, status: 'Searched live', count: rawCount});
        } catch {
          portalStatus.push({source: session.host, status: 'Scan failed', count: 0});
        } finally {
          client.close();
        }
      } else {
        portalStatus.push({source: session.host, status: 'Reconnect required', count: 0});
      }
    }

    // 2. Search configured HTTP FTP servers (DhakaFlix .7/.12/.14 and fs.ebox.live) in parallel
    const defaultPortals = [
      'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/',
      'http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/',
      'http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/',
      'http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/',
      'http://fs.ebox.live/',
    ];
    const requestedPortals = Array.isArray(req.body?.portals)
      ? req.body.portals.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
      : defaultPortals;

    const getPortalLabel = (parsed: URL): string => {
      const decodedPath = (() => {
        try {
          return decodeURIComponent(parsed.pathname);
        } catch {
          return parsed.pathname;
        }
      })();
      const lower = decodedPath.toLowerCase();
      if (lower.includes('tv-web-series')) return `${parsed.hostname} · TV-WEB-Series`;
      if (lower.includes('hindi')) return `${parsed.hostname} · Hindi Movies`;
      if (lower.includes('english') && lower.includes('1080p')) {
        return `${parsed.hostname} · English Movies (1080p)`;
      }
      if (lower.includes('english')) return `${parsed.hostname} · English Movies`;
      return parsed.hostname;
    };

    const sortedPortals = [...requestedPortals].sort((a, b) => {
      if (!requestedKind) return 0;
      const aTv = /tv-web-series|172\.16\.50\.12/i.test(a) ? 1 : 0;
      const bTv = /tv-web-series|172\.16\.50\.12/i.test(b) ? 1 : 0;
      return requestedKind === 'Series' ? bTv - aTv : aTv - bTv;
    });

    await Promise.all(
      sortedPortals.slice(0, 6).map(async (portalUrl: string) => {
        let parsed: URL;
        try {
          parsed = new URL(portalUrl.startsWith('http') ? portalUrl : `http://${portalUrl}`);
        } catch {
          return;
        }
        const hostLabel = getPortalLabel(parsed);
        const portalIsSeries = /tv-web-series|172\.16\.50\.12/i.test(portalUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;

        try {
          await resolveAllowedHost(parsed.hostname, ALLOW_LAN_INDEX);
        } catch {
          portalStatus.push({
            source: hostLabel,
            status: 'Requires local ISP/BDIX network (ALLOW_LAN_INDEX=true)',
            count: 0,
          });
          return;
        }

        let foundCount = 0;
        const queue: Array<{url: string; depth: number; priority: number}> = [
          {url: parsed.toString(), depth: 0, priority: 1},
        ];
        const visited = new Set<string>([parsed.toString()]);
        let scanned = 0;

        try {
          while (queue.length > 0 && scanned < 16 && foundCount < 30) {
            queue.sort((a, b) => b.priority - a.priority);
            const {url: currentUrl, depth} = queue.shift()!;
            scanned += 1;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            const upstream = await fetch(currentUrl, {
              signal: controller.signal,
              redirect: 'manual',
              headers: {Accept: 'text/html', 'User-Agent': 'Framevault-Search/1.0'},
            }).finally(() => clearTimeout(timer));

            if (!upstream.ok) continue;
            const html = (await upstream.text()).slice(0, MAX_INDEX_BYTES);
            const {folders, files} = parseDirectoryIndexHtml(html, currentUrl);

            for (const file of files) {
              if (matchesQuery(file.title) || matchesQuery(file.name)) {
                foundCount += 1;
                const resolvedKind: 'Movie' | 'Series' = portalIsSeries ? 'Series' : file.kind;
                const kindBonus =
                  requestedKind && requestedKind === resolvedKind ? 20 : 0;
                const hitBase = {
                  id: `http-${parsed.hostname}-${file.url}`,
                  source: hostLabel,
                  sourceType: 'http-portal' as const,
                  title: file.title,
                  name: file.name,
                  kind: resolvedKind,
                  year: file.year,
                  quality: file.quality,
                  url: file.url,
                  streamUrl: `/api/index/stream?url=${encodeURIComponent(file.url)}`,
                  subtitleUrl: file.subtitleUrl,
                  ext: file.ext,
                };
                hits.push({...hitBase, score: scoreHit(hitBase) + kindBonus});
              }
            }

            if (depth < 3) {
              for (const folder of folders) {
                if (visited.has(folder.url)) continue;
                if (isFolderWorthScanning(folder.name)) {
                  visited.add(folder.url);
                  const priority = matchesQuery(folder.name)
                    ? 10
                    : requestedYear && folder.name.includes(String(requestedYear))
                      ? 6
                      : 2;
                  queue.push({url: folder.url, depth: depth + 1, priority});
                }
              }
            }
          }
          portalStatus.push({source: hostLabel, status: 'Searched live', count: foundCount});
        } catch {
          portalStatus.push({
            source: hostLabel,
            status: 'Unreachable from this network',
            count: 0,
          });
        }
      }),
    );

    hits.sort((a, b) => b.score - a.score);
    const topHits = hits.slice(0, 60);

    res.json({
      query: rawQuery,
      bestMatch: topHits[0] ?? null,
      results: topHits,
      portals: portalStatus,
    });
  });

  // Safe byte-range proxy so HTTP/BDIX FTP videos play inside the in-house webapp player
  app.get('/api/index/stream', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).send('Missing video URL.');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).send('Invalid video URL.');
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).send('Only http:// and https:// streams are supported.');
      return;
    }

    const mime = getMediaMime(parsed.pathname);
    if (!mime) {
      res.status(415).send('Unsupported video file format.');
      return;
    }

    try {
      await resolveAllowedHost(parsed.hostname, ALLOW_LAN_INDEX);
    } catch (err) {
      res
        .status(403)
        .send(
          err instanceof Error
            ? err.message
            : 'Stream host cannot be reached from this hosted preview.',
        );
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const headers: Record<string, string> = {'User-Agent': 'Framevault-Player/1.0'};
      if (typeof req.headers.range === 'string' && req.headers.range.startsWith('bytes=')) {
        headers.Range = req.headers.range;
      }

      const upstream = await fetch(parsed.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (upstream.status !== 200 && upstream.status !== 206) {
        res.status(upstream.status >= 400 ? upstream.status : 502).send('Could not stream video.');
        return;
      }

      const outHeaders: Record<string, string> = {
        'Content-Type': upstream.headers.get('content-type') || mime,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      };
      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      if (contentLength) outHeaders['Content-Length'] = contentLength;
      if (contentRange) outHeaders['Content-Range'] = contentRange;

      res.writeHead(upstream.status, outHeaders);
      if (!upstream.body) {
        res.end();
        return;
      }

      const reader = upstream.body.getReader();
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done || res.writableEnded || res.destroyed) break;
          if (value && value.length > 0) {
            const ok = res.write(Buffer.from(value));
            if (!ok) {
              await new Promise<void>((resolve) => res.once('drain', () => resolve()));
            }
          }
        }
      } finally {
        reader.releaseLock();
        if (!res.writableEnded) res.end();
      }
    } catch {
      if (!res.headersSent) res.status(502).send('Stream interrupted or unreachable.');
      else if (!res.writableEnded) res.end();
    }
  });

  // Fetch & parse HTTP directory index servers (172.16.50.7, fs.ebox.live, etc.)
  app.post('/api/index/fetch', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({error: 'Enter an HTTP directory URL to scan.'});
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl.startsWith('http') ? rawUrl : `http://${rawUrl}`);
      } catch {
        res.status(400).json({error: 'Enter a valid http:// or https:// URL.'});
        return;
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        res.status(400).json({error: 'Only http:// and https:// directory URLs are supported.'});
        return;
      }

      await resolveAllowedHost(parsedUrl.hostname, ALLOW_LAN_INDEX);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      let response: globalThis.Response;
      try {
        response = await fetch(parsedUrl.toString(), {
          method: 'GET',
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'User-Agent': 'Framevault-IndexReader/1.0',
          },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') || '';
        res.status(400).json({
          error: `Portal redirected to ${location || 'another address'}. Try scanning the exact directory URL.`,
        });
        return;
      }
      if (!response.ok) {
        res.status(502).json({
          error: `Portal responded with HTTP ${response.status}. Verify it is reachable from your network.`,
        });
        return;
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_INDEX_BYTES) {
        res.status(413).json({error: 'Directory page is too large to parse safely.'});
        return;
      }

      const html = (await response.text()).slice(0, MAX_INDEX_BYTES);
      const {folders, files, subtitles} = parseDirectoryIndexHtml(html, parsedUrl.toString());

      res.json({
        url: parsedUrl.toString(),
        hostname: parsedUrl.hostname,
        folders,
        files,
        subtitles,
      });
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      const message = isAbort
        ? 'Connection timed out. BDIX portals (172.16.50.7, 172.16.50.12, 172.16.50.14, fs.ebox.live) are only reachable directly from a participating ISP network.'
        : error instanceof Error
          ? error.message
          : 'Could not reach that HTTP directory server.';
      res.status(400).json({error: message});
    }
  });

  app.post('/api/ftp/session', async (req: Request, res: Response) => {
    try {
      cleanupExpiredSessions();
      const body = req.body ?? {};
      const rawHost = typeof body.host === 'string' ? body.host : '';
      const user = typeof body.user === 'string' && body.user.trim() ? body.user.trim() : 'anonymous';
      const password = typeof body.password === 'string' ? body.password : '';
      const secure = Boolean(body.secure);
      const startPath = sanitizeRemotePath(body.path ?? '/');

      const {host, port} = parseHostAndPort(rawHost, body.port ? Number(body.port) : 21);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        res.status(400).json({error: 'Port must be between 1 and 65535.'});
        return;
      }

      const resolvedIp = await resolveAllowedHost(host, ALLOW_LAN_INDEX);
      const token = crypto.randomBytes(24).toString('hex');
      const session: FtpSession = {
        token,
        host,
        port,
        user,
        password,
        secure,
        resolvedIp,
        createdAt: Date.now(),
      };

      const client = await openFtpClient(session);
      try {
        const listing = await listDirectoryEntries(client, startPath);
        sessions.set(token, session);
        res.json({token, host, port, secure, user, path: startPath, ...listing});
      } finally {
        client.close();
      }
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to connect to the FTP server.',
      });
    }
  });

  app.post('/api/ftp/list', async (req: Request, res: Response) => {
    try {
      cleanupExpiredSessions();
      const body = req.body ?? {};
      const token = typeof body.token === 'string' ? body.token : '';
      const session = sessions.get(token);
      if (!session) {
        res.status(401).json({error: 'FTP session expired. Please reconnect to your server.'});
        return;
      }
      const targetPath = sanitizeRemotePath(body.path ?? '/');
      const client = await openFtpClient(session);
      try {
        const listing = await listDirectoryEntries(client, targetPath);
        res.json({path: targetPath, ...listing});
      } finally {
        client.close();
      }
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Could not list files on the FTP server.',
      });
    }
  });

  // Stream a sidecar .srt/.vtt subtitle straight from the active FTP server as WebVTT
  app.get('/api/ftp/subtitle', async (req: Request, res: Response) => {
    cleanupExpiredSessions();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const session = sessions.get(token);
    if (!session) {
      res.status(401).send('FTP session expired.');
      return;
    }

    let remotePath: string;
    try {
      remotePath = sanitizeRemotePath(req.query.path);
    } catch {
      res.status(400).send('Invalid subtitle path.');
      return;
    }

    if (!isSubtitleFilename(remotePath)) {
      res.status(415).send('Only .srt and .vtt subtitles are supported.');
      return;
    }

    const client = await openFtpClient(session).catch(() => null);
    if (!client) {
      res.status(502).send('Could not connect to the FTP server.');
      return;
    }

    try {
      const collector = new BufferCollectWritable(MAX_SUBTITLE_BYTES);
      await client.downloadTo(collector, remotePath);
      const vtt = srtToVtt(collector.getText());
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(vtt);
    } catch {
      res.status(404).send('Subtitle file could not be loaded from FTP.');
    } finally {
      client.close();
    }
  });

  app.delete('/api/ftp/session', (req: Request, res: Response) => {
    const token =
      typeof req.query.token === 'string'
        ? req.query.token
        : typeof req.body?.token === 'string'
          ? req.body.token
          : '';
    if (token) sessions.delete(token);
    res.json({ok: true});
  });

  app.get('/api/ftp/stream', async (req: Request, res: Response) => {
    cleanupExpiredSessions();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const session = sessions.get(token);
    if (!session) {
      res.status(401).send('FTP session expired. Reconnect to stream this file.');
      return;
    }

    let remotePath: string;
    try {
      remotePath = sanitizeRemotePath(req.query.path);
    } catch {
      res.status(400).send('Invalid file path.');
      return;
    }

    const mime = getMediaMime(remotePath);
    if (!mime) {
      res.status(415).send('Unsupported media file type.');
      return;
    }

    const client = await openFtpClient(session).catch(() => null);
    if (!client) {
      res.status(502).send('Could not connect to the FTP server.');
      return;
    }

    let closed = false;
    const closeClient = () => {
      if (!closed) {
        closed = true;
        client.close();
      }
    };
    req.on('close', closeClient);

    try {
      const fileSize = await client.size(remotePath);
      if (!fileSize || fileSize <= 0) {
        closeClient();
        res.status(404).send('File not found or empty on FTP server.');
        return;
      }

      const rangeHeader = req.headers.range;
      let start = 0;
      let end = Math.min(fileSize - 1, MAX_STREAM_CHUNK - 1);

      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const parts = rangeHeader.replace(/bytes=/, '').split('-');
        const parsedStart = Number.parseInt(parts[0], 10);
        if (!Number.isNaN(parsedStart) && parsedStart >= 0 && parsedStart < fileSize) start = parsedStart;
        const parsedEnd = parts[1] ? Number.parseInt(parts[1], 10) : NaN;
        end =
          !Number.isNaN(parsedEnd) && parsedEnd >= start
            ? Math.min(parsedEnd, fileSize - 1, start + MAX_STREAM_CHUNK - 1)
            : Math.min(start + MAX_STREAM_CHUNK - 1, fileSize - 1);
        const contentLength = end - start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': contentLength,
          'Content-Type': mime,
          'Cache-Control': 'no-store',
        });
        const sink = new RangeLimitWritable(res, contentLength, closeClient);
        await client.downloadTo(sink, remotePath, start).catch(() => {});
      } else {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': fileSize,
          'Content-Type': mime,
          'Cache-Control': 'no-store',
        });
        await client.downloadTo(res, remotePath, 0).catch(() => {
          if (!res.writableEnded) res.end();
        });
      }
    } catch {
      if (!res.headersSent) res.status(500).send('Unable to stream file from FTP server.');
    } finally {
      closeClient();
    }
  });

  // Real-time FFmpeg adaptive bitrate transcoding for slow FTP/BDIX links
  const TRANSCODE_PROFILES = {
    '720p': {height: 720, crf: '25', maxrate: '1800k', bufsize: '3600k', audioBitrate: '96k', label: '720p'},
    '480p': {height: 480, crf: '28', maxrate: '850k', bufsize: '1700k', audioBitrate: '64k', label: '480p'},
    '360p': {height: 360, crf: '30', maxrate: '450k', bufsize: '900k', audioBitrate: '48k', label: '360p'},
  } as const;
  type TranscodeQuality = keyof typeof TRANSCODE_PROFILES;

  let cachedFfmpegAvailable: boolean | null = null;
  const checkFfmpegAvailable = (): Promise<boolean> => {
    if (cachedFfmpegAvailable !== null) return Promise.resolve(cachedFfmpegAvailable);
    return new Promise((resolve) => {
      const proc = spawn('ffmpeg', ['-version'], {stdio: 'ignore'});
      proc.on('error', () => {
        cachedFfmpegAvailable = false;
        resolve(false);
      });
      proc.on('close', (code) => {
        cachedFfmpegAvailable = code === 0;
        resolve(cachedFfmpegAvailable);
      });
    });
  };

  app.get('/api/transcode/capabilities', async (_req: Request, res: Response) => {
    const available = await checkFfmpegAvailable();
    res.json({
      available,
      profiles: available
        ? [
            {id: 'original', label: 'Original (HD)'},
            {id: '720p', label: '720p · Fast', maxrate: '1.8 Mbps'},
            {id: '480p', label: '480p · Saver', maxrate: '850 kbps'},
            {id: '360p', label: '360p · Low Data', maxrate: '450 kbps'},
          ]
        : [{id: 'original', label: 'Original (HD)'}],
    });
  });

  app.get('/api/transcode/stream', async (req: Request, res: Response) => {
    const qRaw = typeof req.query.quality === 'string' ? req.query.quality.trim() : '480p';
    const quality = (qRaw in TRANSCODE_PROFILES ? qRaw : '480p') as TranscodeQuality;
    const profile = TRANSCODE_PROFILES[quality];

    const startRaw = Number.parseFloat(typeof req.query.start === 'string' ? req.query.start : '0');
    const startSec = Number.isFinite(startRaw) && startRaw > 0 ? Math.min(startRaw, 60 * 60 * 12) : 0;

    const available = await checkFfmpegAvailable();
    if (!available) {
      res.status(501).send('Adaptive transcoding is unavailable on this server.');
      return;
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const ftpPathRaw = req.query.path;

    let inputTarget = 'pipe:0';
    let ftpClient: FtpClient | null = null;

    if (rawUrl) {
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).send('Invalid video URL.');
        return;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        res.status(400).send('Only http:// and https:// streams can be transcoded.');
        return;
      }
      if (!getMediaMime(parsed.pathname)) {
        res.status(415).send('Unsupported video format.');
        return;
      }
      try {
        await resolveAllowedHost(parsed.hostname, ALLOW_LAN_INDEX);
      } catch (err) {
        res
          .status(403)
          .send(err instanceof Error ? err.message : 'Stream host cannot be reached.');
        return;
      }
      inputTarget = parsed.toString();
    } else if (token) {
      cleanupExpiredSessions();
      const session = sessions.get(token);
      if (!session) {
        res.status(401).send('FTP session expired.');
        return;
      }
      let remotePath: string;
      try {
        remotePath = sanitizeRemotePath(ftpPathRaw);
      } catch {
        res.status(400).send('Invalid file path.');
        return;
      }
      if (!getMediaMime(remotePath)) {
        res.status(415).send('Unsupported video format.');
        return;
      }
      ftpClient = await openFtpClient(session).catch(() => null);
      if (!ftpClient) {
        res.status(502).send('Could not connect to the FTP server.');
        return;
      }
      (req as Request & {_remotePath?: string})._remotePath = remotePath;
    } else {
      res.status(400).send('Missing stream source.');
      return;
    }

    const args: string[] = ['-hide_banner', '-loglevel', 'error'];
    if (startSec > 0 && inputTarget !== 'pipe:0') {
      args.push('-ss', startSec.toFixed(2));
    }
    args.push('-i', inputTarget);
    if (startSec > 0 && inputTarget === 'pipe:0') {
      args.push('-ss', startSec.toFixed(2));
    }
    args.push(
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-vf', `scale=-2:'min(${profile.height},ih)'`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-tune', 'zerolatency',
      '-crf', profile.crf,
      '-maxrate', profile.maxrate,
      '-bufsize', profile.bufsize,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', profile.audioBitrate,
      '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      'pipe:1',
    );

    const ff = spawn('ffmpeg', args, {
      stdio: [inputTarget === 'pipe:0' ? 'pipe' : 'ignore', 'pipe', 'ignore'],
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        ff.kill('SIGKILL');
      } catch {}
      if (ftpClient) {
        try {
          ftpClient.close();
        } catch {}
        ftpClient = null;
      }
    };

    req.on('close', cleanup);
    res.on('error', cleanup);

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Framevault-Quality': quality,
    });

    if (ff.stdout) {
      ff.stdout.pipe(res);
    } else {
      cleanup();
      res.end();
      return;
    }
    ff.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
    ff.on('close', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });

    if (ftpClient && ff.stdin) {
      const remotePath = (req as Request & {_remotePath?: string})._remotePath || '';
      ff.stdin.on('error', () => cleanup());
      void ftpClient.downloadTo(ff.stdin, remotePath, 0).catch(() => cleanup());
    }
  });

  // Resolve sibling episodes in the same HTTP/BDIX or raw FTP folder for Next Episode UI + preloading
  function parseEpisodeInfo(fileName: string): {season: number | null; episode: number | null; label: string} {
    const clean = decodeURIComponent(fileName).replace(/\.[a-z0-9]{2,4}$/i, '');
    const sxe = clean.match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
    if (sxe) {
      const s = Number.parseInt(sxe[1], 10);
      const e = Number.parseInt(sxe[2], 10);
      return {
        season: s,
        episode: e,
        label: `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`,
      };
    }
    const nxm = clean.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    if (nxm) {
      const s = Number.parseInt(nxm[1], 10);
      const e = Number.parseInt(nxm[2], 10);
      return {
        season: s,
        episode: e,
        label: `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`,
      };
    }
    const epOnly = clean.match(/\b(?:episode|ep)[\s._-]*(\d{1,3})\b/i);
    if (epOnly) {
      const e = Number.parseInt(epOnly[1], 10);
      return {season: null, episode: e, label: `Ep ${String(e).padStart(2, '0')}`};
    }
    return {season: null, episode: null, label: ''};
  }

  function cleanEpisodeDisplayTitle(fileName: string): string {
    return decodeURIComponent(fileName)
      .replace(/\.[a-z0-9]{2,4}$/i, '')
      .replace(/\b(2160p|1080p|720p|480p|bluray|web-?dl|webrip|hdrip|hdtv|x264|x265|hevc|aac|dts|yts|rarbg)\b.*$/i, '')
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  app.post('/api/episodes/resolve', async (req: Request, res: Response) => {
    const streamUrl = typeof req.body?.streamUrl === 'string' ? req.body.streamUrl.trim() : '';
    if (!streamUrl) {
      res.json({episodes: [], currentIndex: -1, nextEpisode: null});
      return;
    }

    try {
      const parsedProxy = new URL(streamUrl, 'http://localhost');

      // Case A: HTTP/BDIX index proxy stream
      if (parsedProxy.pathname === '/api/index/stream') {
        const targetRaw = parsedProxy.searchParams.get('url') || '';
        const target = new URL(targetRaw);
        if (target.protocol !== 'http:' && target.protocol !== 'https:') {
          res.json({episodes: [], currentIndex: -1, nextEpisode: null});
          return;
        }
        await resolveAllowedHost(target.hostname, ALLOW_LAN_INDEX);

        const lastSlash = target.pathname.lastIndexOf('/');
        if (lastSlash < 0) {
          res.json({episodes: [], currentIndex: -1, nextEpisode: null});
          return;
        }
        const currentFileName = decodeURIComponent(target.pathname.slice(lastSlash + 1));
        const parentUrl = `${target.origin}${target.pathname.slice(0, lastSlash + 1)}`;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        try {
          const upstream = await fetch(parentUrl, {
            method: 'GET',
            headers: {'User-Agent': 'Framevault-Episodes/1.0'},
            redirect: 'manual',
            signal: controller.signal,
          });
          if (!upstream.ok) {
            res.json({episodes: [], currentIndex: -1, nextEpisode: null});
            return;
          }
          const html = (await upstream.text()).slice(0, MAX_INDEX_BYTES);
          const {files, subtitles} = parseDirectoryIndexHtml(html, parentUrl);

          const sorted = [...files].sort((a, b) => {
            const pa = parseEpisodeInfo(a.name);
            const pb = parseEpisodeInfo(b.name);
            if (pa.season !== null && pb.season !== null && pa.season !== pb.season) {
              return pa.season - pb.season;
            }
            if (pa.episode !== null && pb.episode !== null && pa.episode !== pb.episode) {
              return pa.episode - pb.episode;
            }
            return a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'});
          });

          const episodes = sorted.map((file, idx) => {
            const info = parseEpisodeInfo(file.name);
            const subObj = matchSubtitleFile(file.name, subtitles);
            return {
              index: idx,
              label: info.label || `Ep ${String(idx + 1).padStart(2, '0')}`,
              season: info.season,
              episode: info.episode,
              fileName: file.name,
              title: cleanEpisodeDisplayTitle(file.name) || file.name,
              streamUrl: `/api/index/stream?url=${encodeURIComponent(file.url)}`,
              rawUrl: file.url,
              subtitleUrl: subObj
                ? `/api/subtitles/vtt?url=${encodeURIComponent(subObj.url)}`
                : undefined,
            };
          });

          const currentIndex = episodes.findIndex(
            (ep) =>
              ep.fileName.toLowerCase() === currentFileName.toLowerCase() ||
              ep.rawUrl === target.toString(),
          );
          const nextEpisode =
            currentIndex >= 0 && currentIndex + 1 < episodes.length
              ? episodes[currentIndex + 1]
              : null;

          res.json({episodes, currentIndex, nextEpisode});
          return;
        } finally {
          clearTimeout(timeout);
        }
      }

      // Case B: Raw FTP session stream
      if (parsedProxy.pathname === '/api/ftp/stream') {
        cleanupExpiredSessions();
        const token = parsedProxy.searchParams.get('token') || '';
        const session = sessions.get(token);
        if (!session) {
          res.json({episodes: [], currentIndex: -1, nextEpisode: null});
          return;
        }
        const remotePath = sanitizeRemotePath(parsedProxy.searchParams.get('path'));
        const lastSlash = remotePath.lastIndexOf('/');
        const parentDir = lastSlash > 0 ? remotePath.slice(0, lastSlash) : '/';
        const currentFileName = remotePath.slice(lastSlash + 1);

        const client = await openFtpClient(session).catch(() => null);
        if (!client) {
          res.json({episodes: [], currentIndex: -1, nextEpisode: null});
          return;
        }
        try {
          const listing = await client.list(parentDir);
          const videoFiles = listing.filter((f) => f.isFile && Boolean(getMediaMime(f.name)));
          const subFiles = listing.filter((f) => f.isFile && /\.(srt|vtt)$/i.test(f.name));

          videoFiles.sort((a, b) => {
            const pa = parseEpisodeInfo(a.name);
            const pb = parseEpisodeInfo(b.name);
            if (pa.season !== null && pb.season !== null && pa.season !== pb.season) {
              return pa.season - pb.season;
            }
            if (pa.episode !== null && pb.episode !== null && pa.episode !== pb.episode) {
              return pa.episode - pb.episode;
            }
            return a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'});
          });

          const episodes = videoFiles.map((file, idx) => {
            const info = parseEpisodeInfo(file.name);
            const fullPath = parentDir === '/' ? `/${file.name}` : `${parentDir}/${file.name}`;
            const matchedSub = matchSubtitleFile(file.name, subFiles);
            const subPath = matchedSub
              ? parentDir === '/'
                ? `/${matchedSub.name}`
                : `${parentDir}/${matchedSub.name}`
              : null;
            return {
              index: idx,
              label: info.label || `Ep ${String(idx + 1).padStart(2, '0')}`,
              season: info.season,
              episode: info.episode,
              fileName: file.name,
              title: cleanEpisodeDisplayTitle(file.name) || file.name,
              streamUrl: `/api/ftp/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(fullPath)}`,
              ftpPath: fullPath,
              subtitleUrl: subPath
                ? `/api/ftp/subtitle?token=${encodeURIComponent(token)}&path=${encodeURIComponent(subPath)}`
                : undefined,
            };
          });

          const currentIndex = episodes.findIndex(
            (ep) => ep.fileName.toLowerCase() === currentFileName.toLowerCase(),
          );
          const nextEpisode =
            currentIndex >= 0 && currentIndex + 1 < episodes.length
              ? episodes[currentIndex + 1]
              : null;

          res.json({episodes, currentIndex, nextEpisode});
          return;
        } finally {
          client.close();
        }
      }

      res.json({episodes: [], currentIndex: -1, nextEpisode: null});
    } catch {
      res.json({episodes: [], currentIndex: -1, nextEpisode: null});
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const sendPagesHub = (_req: Request, res: Response) => {
    const candidate = isProd
      ? path.resolve(__dirname, 'dist', 'pages.html')
      : path.resolve(__dirname, 'public', 'pages.html');
    res.sendFile(candidate);
  };
  app.get(['/pages', '/webfiles', '/downloads'], sendPagesHub);

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({server: {middlewareMode: true}, appType: 'spa'});
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({server, path: '/ws/remote', maxPayload: 8192});

  wss.on('connection', (ws, req) => {
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : req.socket.remoteAddress) || 'unknown';

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData)) as Record<string, unknown>;
      } catch {
        sendWsJson(ws, {type: 'error', error: 'Invalid message format.'});
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'register' && msg.role === 'tv') {
        cleanupRemoteRooms();
        const requestedCode =
          typeof msg.code === 'string' && /^\d{4,5}$/.test(msg.code.trim()) ? msg.code.trim() : '';
        let room = requestedCode ? remoteRooms.get(requestedCode) : undefined;
        if (room && room.tv && room.tv !== ws && room.tv.readyState === WebSocket.OPEN) {
          room = undefined;
        }
        if (!room) {
          if (remoteRooms.size >= MAX_REMOTE_ROOMS) {
            sendWsJson(ws, {type: 'error', error: 'Too many active TV screens right now.'});
            return;
          }
          const code = requestedCode && !remoteRooms.has(requestedCode)
            ? requestedCode
            : generateRoomCode();
          room = {
            code,
            tv: ws,
            phones: new Set(),
            state: defaultTvState(),
            updatedAt: Date.now(),
          };
          remoteRooms.set(code, room);
        } else {
          room.tv = ws;
          room.updatedAt = Date.now();
        }
        socketRoomMap.set(ws, {code: room.code, role: 'tv'});
        sendWsJson(ws, {
          type: 'registered',
          role: 'tv',
          code: room.code,
          state: room.state,
          phoneCount: room.phones.size,
        });
        broadcastRoomPresence(room);
        return;
      }

      if (type === 'pair') {
        const now = Date.now();
        const attempt = failedPairAttempts.get(clientIp);
        if (attempt && attempt.resetAt > now && attempt.count >= 12) {
          sendWsJson(ws, {
            type: 'error',
            error: 'Too many pairing attempts. Wait a minute and try again.',
          });
          return;
        }
        const code = typeof msg.code === 'string' ? msg.code.replace(/\D/g, '').trim() : '';
        const room = remoteRooms.get(code);
        if (!room) {
          const next = attempt && attempt.resetAt > now
            ? {count: attempt.count + 1, resetAt: attempt.resetAt}
            : {count: 1, resetAt: now + 60_000};
          failedPairAttempts.set(clientIp, next);
          sendWsJson(ws, {
            type: 'error',
            error: 'No TV screen found with that code. Check the 4-digit code on your TV.',
          });
          return;
        }
        // Remove from any previous room first
        const prev = socketRoomMap.get(ws);
        if (prev && prev.code !== code) {
          const prevRoom = remoteRooms.get(prev.code);
          if (prevRoom) {
            prevRoom.phones.delete(ws);
            broadcastRoomPresence(prevRoom);
          }
        }
        room.phones.add(ws);
        room.updatedAt = now;
        socketRoomMap.set(ws, {code: room.code, role: 'phone'});
        sendWsJson(ws, {
          type: 'paired',
          role: 'phone',
          code: room.code,
          tvConnected: Boolean(room.tv && room.tv.readyState === WebSocket.OPEN),
          state: room.state,
        });
        broadcastRoomPresence(room);
        return;
      }

      if (type === 'state') {
        const membership = socketRoomMap.get(ws);
        if (!membership || membership.role !== 'tv') return;
        const room = remoteRooms.get(membership.code);
        if (!room) return;
        const incoming = msg.state && typeof msg.state === 'object'
          ? (msg.state as Partial<TvRemoteState>)
          : {};
        room.state = {
          title: typeof incoming.title === 'string' ? incoming.title.slice(0, 200) : null,
          playing: Boolean(incoming.playing),
          currentTime:
            typeof incoming.currentTime === 'number' && Number.isFinite(incoming.currentTime)
              ? Math.max(0, incoming.currentTime)
              : room.state.currentTime,
          duration:
            typeof incoming.duration === 'number' && Number.isFinite(incoming.duration)
              ? Math.max(0, incoming.duration)
              : room.state.duration,
          volume:
            typeof incoming.volume === 'number' && Number.isFinite(incoming.volume)
              ? Math.max(0, Math.min(1, incoming.volume))
              : room.state.volume,
          muted: typeof incoming.muted === 'boolean' ? incoming.muted : room.state.muted,
          subtitlesOn:
            typeof incoming.subtitlesOn === 'boolean'
              ? incoming.subtitlesOn
              : room.state.subtitlesOn,
          view:
            incoming.view === 'home' || incoming.view === 'player' || incoming.view === 'search'
              ? incoming.view
              : room.state.view,
        };
        room.updatedAt = Date.now();
        for (const phone of room.phones) {
          sendWsJson(phone, {type: 'state:sync', state: room.state});
        }
        return;
      }

      if (type === 'command') {
        const membership = socketRoomMap.get(ws);
        if (!membership || membership.role !== 'phone') {
          sendWsJson(ws, {type: 'error', error: 'Pair with a TV code first.'});
          return;
        }
        const room = remoteRooms.get(membership.code);
        if (!room || !room.tv || room.tv.readyState !== WebSocket.OPEN) {
          sendWsJson(ws, {type: 'error', error: 'TV screen is currently offline.'});
          return;
        }
        const command = typeof msg.command === 'string' ? (msg.command as RemoteCommandType) : null;
        if (!command || !REMOTE_COMMANDS.has(command)) {
          sendWsJson(ws, {type: 'error', error: 'Unsupported remote command.'});
          return;
        }
        const rawPayload =
          msg.payload && typeof msg.payload === 'object'
            ? (msg.payload as Record<string, unknown>)
            : {};
        const cleanPayload: RemoteCommandPayload = {};

        if (command === 'seek') {
          if (typeof rawPayload.delta === 'number' && Number.isFinite(rawPayload.delta)) {
            cleanPayload.delta = Math.max(-600, Math.min(600, rawPayload.delta));
          }
          if (typeof rawPayload.time === 'number' && Number.isFinite(rawPayload.time)) {
            cleanPayload.time = Math.max(0, rawPayload.time);
          }
        } else if (command === 'volume') {
          if (typeof rawPayload.delta === 'number' && Number.isFinite(rawPayload.delta)) {
            cleanPayload.delta = Math.max(-1, Math.min(1, rawPayload.delta));
          }
          if (typeof rawPayload.value === 'number' && Number.isFinite(rawPayload.value)) {
            cleanPayload.value = Math.max(0, Math.min(1, rawPayload.value));
          }
        } else if (command === 'nav') {
          const dir = rawPayload.dir;
          if (dir === 'up' || dir === 'down' || dir === 'left' || dir === 'right' || dir === 'ok') {
            cleanPayload.dir = dir;
          } else {
            return;
          }
        } else if (command === 'search') {
          cleanPayload.query =
            typeof rawPayload.query === 'string' ? rawPayload.query.slice(0, 160) : '';
        } else if (command === 'cast') {
          if (!isSafeCastUrl(rawPayload.url)) {
            sendWsJson(ws, {type: 'error', error: 'Invalid video URL for TV cast.'});
            return;
          }
          cleanPayload.url = rawPayload.url.trim();
          cleanPayload.title =
            typeof rawPayload.title === 'string' ? rawPayload.title.slice(0, 200) : 'FTP Video';
          if (isSafeCastUrl(rawPayload.subtitleUrl)) {
            cleanPayload.subtitleUrl = rawPayload.subtitleUrl.trim();
          }
          if (rawPayload.kind === 'Movie' || rawPayload.kind === 'Series') {
            cleanPayload.kind = rawPayload.kind;
          }
          if (typeof rawPayload.year === 'number' && Number.isFinite(rawPayload.year)) {
            cleanPayload.year = rawPayload.year;
          }
        }

        room.updatedAt = Date.now();
        sendWsJson(room.tv, {type: 'command', command, payload: cleanPayload});
        return;
      }

      if (type === 'ping') {
        sendWsJson(ws, {type: 'pong'});
      }
    });

    ws.on('close', () => {
      const membership = socketRoomMap.get(ws);
      if (!membership) return;
      const room = remoteRooms.get(membership.code);
      if (!room) return;
      if (membership.role === 'tv' && room.tv === ws) {
        room.tv = null;
      } else if (membership.role === 'phone') {
        room.phones.delete(ws);
      }
      room.updatedAt = Date.now();
      broadcastRoomPresence(room);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanIpv4Addresses();
    console.log(
      `Framevault server listening on http://localhost:${PORT}${
        ALLOW_LAN_INDEX ? ' (LAN/BDIX mode enabled)' : ''
      }`,
    );
    if (lanIps.length > 0) {
      console.log(`Same Wi-Fi TV URL: http://${lanIps[0]}:${PORT}/?tv=1`);
    }
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
