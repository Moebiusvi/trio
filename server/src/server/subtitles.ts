/** Makes the one kind of subtitles browsers show, WebVTT, out of .srt, .ass and .vtt files. */
import type { LibraryReader } from '../fs/library-reader.js';

export interface Line {
  /** In seconds. */
  from: number;
  to: number;
  text: string;
}

const LARGEST = 8_000_000;

/** Null for something so big that it can't be subtitles. */
export async function readSubtitles(library: LibraryReader, file: string): Promise<Buffer | null> {
  const bytes = await library.piece(file, 0, LARGEST + 1);
  return bytes.length > LARGEST ? null : bytes;
}

/** Tried in this order. Old files don't say what they are, so what comes out has to look right. */
const ENCODINGS: { name: string; mark?: number; looks?: RegExp }[] = [
  { name: 'utf-16le', mark: 0xfffe },
  { name: 'utf-16be', mark: 0xfeff },
  { name: 'utf-8' },
  // Japanese has kana in it. Four Chinese characters in a row are no accident.
  { name: 'shift_jis', looks: /[\u3041-\u30fe]/ },
  { name: 'gb18030', looks: /[\u4e00-\u9fff]{4}/ },
];

export function textOf(b: Buffer): string {
  const start = b.length > 1 ? b.readUInt16BE() : 0;
  for (const { name, mark, looks } of ENCODINGS) {
    if (mark && mark !== start) continue;
    try {
      const text = new TextDecoder(name, { fatal: !mark }).decode(b);
      if (!looks || looks.test(text)) return text;
    } catch {
      // Not this one.
    }
  }
  return new TextDecoder('windows-1252').decode(b);
}

/** "1:02:03,400", "02:03.400" and "1:02:03.40". */
const CLOCK = String.raw`(?:\d+:)?\d{1,2}:\d{1,2}[,.]\d{1,3}`;
const ARROW = new RegExp(String.raw`^\s*(${CLOCK})\s*-->\s*(${CLOCK})`);
const DIALOGUE = new RegExp(String.raw`^Dialogue:[^,]*,\s*(${CLOCK})\s*,\s*(${CLOCK})\s*,(.*)$`);

const seconds = (clock = '') =>
  clock
    .replace(',', '.')
    .split(':')
    .reduce((sum, part) => sum * 60 + Number(part), 0);

export function linesOf(file: Buffer): Line[] {
  const found: Line[] = [];
  const add = (from: string | undefined, to: string | undefined, marked: string) => {
    // Colours, places on the screen and the like.
    const text = marked.replace(/\{[^{}\n]*\}|<[^<>\n]*>/g, '').trim();
    const line = { from: seconds(from), to: seconds(to), text };
    if (text && line.to > line.from) found.push(line);
  };
  const rows = textOf(file).split(/\r\n?|\n/);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? '';
    const spoken = DIALOGUE.exec(row);
    if (spoken) {
      // Six more fields come before the words, and those can have commas of their own.
      const words = (spoken[3] ?? '').split(',').slice(6).join(',');
      // \p1 draws a shape, with letters for the lines.
      if (/\\p[1-9]/.test(words)) continue;
      add(spoken[1], spoken[2], words.replace(/\\n/gi, '\n').replaceAll('\\h', ' '));
      continue;
    }
    const times = ARROW.exec(row);
    if (!times) continue;
    const first = i + 1;
    while (rows[i + 1]?.trim()) i++;
    add(times[1], times[2], rows.slice(first, i + 1).join('\n'));
  }
  return found.sort((a, b) => a.from - b.from);
}

const clock = (s: number) => new Date(Math.round(s * 1000)).toISOString().slice(11, -1);

export function webVtt(lines: Line[]): string {
  const cues = lines.map(({ from, to, text }) => {
    // An empty line would end the cue.
    const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replace(/\n\n+/g, '\n');
    return `${clock(from)} --> ${clock(to)}\n${safe}\n`;
  });
  return `WEBVTT\n\n${cues.join('\n')}`;
}
