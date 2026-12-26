import type { Card, FileInfo } from '../api/types';

export const plural = (n: number, word: string): string =>
  `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** 5025 → "1:23:45" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** 101 → "1 h 41 min" */
export function length(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

export const timeLeft = (position: number, duration: number | null): string | null =>
  duration && position > 0 && duration > position
    ? `${length((duration - position) / 60)} left`
    : null;

export function bytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v < 10 && i > 2 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export const date = (iso: string): string =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const regions = new Intl.DisplayNames('en', { type: 'region' });
export function country(code: string): string {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Names on posters are often longer than their picture's shape allows for. */
export function quality(width: number | null): string | null {
  if (!width) return null;
  if (width >= 7000) return '8K';
  if (width >= 3200) return '4K';
  if (width >= 1700) return '1080p';
  if (width >= 1200) return '720p';
  return 'SD';
}

export const years = (c: Pick<Card, 'year' | 'endYear' | 'series'>): string | null =>
  !c.year
    ? null
    : c.series && c.endYear && c.endYear !== c.year
      ? `${c.year}–${c.endYear}`
      : String(c.year);

export const KIND = { movie: 'Movie', tv: 'TV show', anime: 'Anime' } as const;

const CODECS: Record<string, string> = {
  h264: 'H.264',
  hevc: 'H.265',
  av1: 'AV1',
  vp9: 'VP9',
  mpeg2video: 'MPEG-2',
  mpeg4: 'MPEG-4',
  aac: 'AAC',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  truehd: 'TrueHD',
  dts: 'DTS',
  flac: 'FLAC',
  opus: 'Opus',
  mp3: 'MP3',
};
export const codec = (c: string | null): string | null =>
  c ? (CODECS[c.toLowerCase()] ?? c.toUpperCase()) : null;

const CHANNELS: Record<number, string> = { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' };

export const fileFacts = (f: FileInfo): string[] =>
  [
    quality(f.width),
    f.hdr,
    codec(f.vcodec),
    [codec(f.acodec), CHANNELS[f.channels ?? 0]].filter(Boolean).join(' '),
    f.duration ? length(f.duration / 60) : null,
    bytes(f.size),
  ].filter((x): x is string => !!x);

/** The script a title is written in, so it gets the right letter shapes. */
export const langOf = (text: string): string | undefined =>
  /[\u3040-\u30ff]/.test(text)
    ? 'ja'
    : /[\uac00-\ud7af]/.test(text)
      ? 'ko'
      : /[\u4e00-\u9fff]/.test(text)
        ? 'zh'
        : undefined;
