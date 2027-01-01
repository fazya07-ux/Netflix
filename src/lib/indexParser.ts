import type {
  MediaKind,
  ParsedIndexFile,
  ParsedIndexFolder,
  ParsedSubtitleFile,
} from '../types';
import {matchSubtitleFile} from './subtitles';

const VIDEO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
};

const SUBTITLE_EXTS = new Set(['.srt', '.vtt']);

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

export function parseReleaseMetadata(filename: string): {
  title: string;
  year: number | null;
  quality: string | null;
  kind: MediaKind;
} {
  const withoutExt = filename.replace(/\.(mp4|mkv|webm|mov|avi|m4v|ts)$/i, '');
  const spaced = withoutExt.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

  const qualityMatch = spaced.match(/\b(2160p|4K|1080p|720p|480p|WEB[- ]?DL|BluRay|HDRip|BDRip)\b/i);
  const quality = qualityMatch ? qualityMatch[1].toUpperCase() : null;

  const isSeries = /\b(S\d{1,2}E\d{1,2}|Season\s*\d{1,2}|Ep(?:isode)?\s*\d{1,3})\b/i.test(spaced);
  const kind: MediaKind = isSeries ? 'Series' : 'Movie';

  const yearMatch = spaced.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  const year = yearMatch ? Number(yearMatch[1]) : null;

  let cleanTitle = spaced;
  const extraIdx = spaced.search(
    /\b(S\d{1,2}E\d{1,2}|Season\s*\d{1,2}|Dual\s*Audio|Hindi|English|x264|x265|HEVC|10bit)\b/i,
  );
  const cutIndex = Math.min(
    yearMatch?.index ?? Infinity,
    qualityMatch?.index ?? Infinity,
    extraIdx === -1 ? Infinity : extraIdx,
  );
  if (Number.isFinite(cutIndex) && cutIndex > 2) {
    cleanTitle = spaced.slice(0, cutIndex).replace(/[\s([\-–]+$/, '').trim();
  }

  return {
    title: cleanTitle || spaced || filename,
    year,
    quality,
    kind,
  };
}

/**
 * Parses Apache / Nginx / h5ai / BDIX directory HTML and automatically pairs
 * sidecar .srt/.vtt subtitle files with matching videos in the same folder.
 */
export function parseDirectoryIndexHtml(
  html: string,
  baseUrl: string,
): {
  folders: ParsedIndexFolder[];
  files: ParsedIndexFile[];
  subtitles: ParsedSubtitleFile[];
} {
  const folders: ParsedIndexFolder[] = [];
  const files: ParsedIndexFile[] = [];
  const subtitles: ParsedSubtitleFile[] = [];
  const seen = new Set<string>();

  let parsedBase: URL;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    return {folders, files, subtitles};
  }

  const anchorRegex =
    /<a\s+[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities((match[1] || match[2] || match[3] || '').trim());
    if (!rawHref) continue;
    if (
      rawHref.startsWith('#') ||
      rawHref.startsWith('?') ||
      rawHref.startsWith('javascript:') ||
      rawHref.startsWith('mailto:') ||
      rawHref === '../' ||
      rawHref === './' ||
      rawHref === '/'
    ) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, parsedBase);
    } catch {
      continue;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.hostname !== parsedBase.hostname) continue;

    const hrefKey = resolved.href;
    if (seen.has(hrefKey)) continue;
    seen.add(hrefKey);

    const labelText = stripTags(match[4] || '');
    const lowerLabel = labelText.toLowerCase();
    if (
      lowerLabel === 'parent directory' ||
      lowerLabel === 'name' ||
      lowerLabel === 'last modified' ||
      lowerLabel === 'size' ||
      lowerLabel === 'description'
    ) {
      continue;
    }

    const decodedPathName = (() => {
      const segments = resolved.pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1] || '';
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    })();

    const extMatch = decodedPathName.match(/(\.[a-z0-9]{2,5})$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : '';
    const mime = VIDEO_MIME[ext];

    if (mime) {
      const meta = parseReleaseMetadata(decodedPathName);
      files.push({
        name: decodedPathName,
        title: meta.title,
        year: meta.year,
        quality: meta.quality,
        kind: meta.kind,
        url: resolved.href,
        ext,
        mime,
      });
    } else if (SUBTITLE_EXTS.has(ext)) {
      subtitles.push({
        name: decodedPathName,
        url: resolved.href,
        ext,
      });
    } else if (resolved.pathname.endsWith('/') || !ext) {
      if (resolved.pathname === parsedBase.pathname) continue;
      const folderName = (labelText || decodedPathName).replace(/\/$/, '').trim();
      if (!folderName || folderName.length > 90) continue;
      folders.push({
        name: folderName,
        url: resolved.href,
      });
    }
  }

  // Pair sidecar .srt/.vtt subtitles to video files automatically
  for (const file of files) {
    const matched = matchSubtitleFile(file.name, subtitles);
    if (matched) {
      file.subtitleUrl = matched.url;
      file.subtitleName = matched.name;
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.title.localeCompare(b.title));

  return {
    folders: folders.slice(0, 120),
    files: files.slice(0, 200),
    subtitles: subtitles.slice(0, 200),
  };
}
