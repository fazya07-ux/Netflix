/**
 * Converts SRT subtitle text into clean WebVTT text for HTML5 <video><track>.
 * Handles UTF-8 BOM, CRLF line endings, comma timestamps, and missing headers.
 */
export function srtToVtt(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) {
    return 'WEBVTT\n\n';
  }
  if (/^WEBVTT\b/i.test(cleaned)) {
    return cleaned + '\n';
  }

  // Convert SRT cue timestamps (00:01:02,345 --> 00:01:05,678) to WebVTT dot format
  const converted = cleaned.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*)(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2$3$4.$5',
  );

  return `WEBVTT\n\n${converted}\n`;
}

function parseTimestampMs(ts: string): number | null {
  const match = ts.match(/^(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/);
  if (!match) return null;
  const [, h, m, s, ms] = match;
  return (
    Number(h) * 3600000 +
    Number(m) * 60000 +
    Number(s) * 1000 +
    Number(ms)
  );
}

function formatTimestampMs(totalMs: number): string {
  const clamped = Math.max(0, Math.round(totalMs));
  const h = Math.floor(clamped / 3600000);
  const m = Math.floor((clamped % 3600000) / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const ms = clamped % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0',
  )}.${String(ms).padStart(3, '0')}`;
}

/**
 * Shifts all WebVTT cue timestamps by offsetSeconds for live sync calibration.
 */
export function shiftVttTimestamps(vtt: string, offsetSeconds: number): string {
  if (!offsetSeconds) return vtt;
  const offsetMs = offsetSeconds * 1000;
  return vtt.replace(
    /(\d{2}:\d{2}:\d{2}\.\d{3})(\s*-->\s*)(\d{2}:\d{2}:\d{2}\.\d{3})/g,
    (full, startStr, arrow, endStr) => {
      const start = parseTimestampMs(startStr);
      const end = parseTimestampMs(endStr);
      if (start === null || end === null) return full;
      return `${formatTimestampMs(start + offsetMs)}${arrow}${formatTimestampMs(end + offsetMs)}`;
    },
  );
}

/**
 * Strips extension and common language suffixes so sidecar subtitles match video files.
 */
export function baseMediaStem(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/\.(mp4|mkv|webm|mov|avi|m4v|ts|srt|vtt)$/i, '')
    .replace(/[._-](en|eng|english|bn|ben|bangla|hi|hin|hindi|es|spa|fr|fre|sdh|cc|forced)$/i, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export function matchSubtitleFile<T extends {name: string}>(
  videoFilename: string,
  subtitles: T[],
): T | undefined {
  if (subtitles.length === 0) return undefined;
  const videoStem = baseMediaStem(videoFilename);
  const exact = subtitles.find((sub) => baseMediaStem(sub.name) === videoStem);
  if (exact) return exact;
  return subtitles.find((sub) => {
    const subStem = baseMediaStem(sub.name);
    return subStem.length >= 4 && (videoStem.includes(subStem) || subStem.includes(videoStem));
  });
}

const LANG_NAMES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  bn: 'Bengali',
  ben: 'Bengali',
  hi: 'Hindi',
  hin: 'Hindi',
  es: 'Spanish',
  spa: 'Spanish',
  fr: 'French',
  fre: 'French',
  de: 'German',
  ger: 'German',
  ar: 'Arabic',
  ara: 'Arabic',
  ja: 'Japanese',
  jpn: 'Japanese',
  ko: 'Korean',
  kor: 'Korean',
  zh: 'Chinese',
  chi: 'Chinese',
  pt: 'Portuguese',
  por: 'Portuguese',
  ru: 'Russian',
  rus: 'Russian',
  it: 'Italian',
  ita: 'Italian',
  tr: 'Turkish',
  tur: 'Turkish',
};

export function normalizeLanguageLabel(codeOrName: string): {code: string; label: string} {
  const clean = (codeOrName || 'en').trim().toLowerCase();
  if (LANG_NAMES[clean]) {
    return {code: clean.slice(0, 2), label: LANG_NAMES[clean]};
  }
  const titled = clean.charAt(0).toUpperCase() + clean.slice(1);
  return {code: clean.slice(0, 2) || 'en', label: titled || 'English'};
}
