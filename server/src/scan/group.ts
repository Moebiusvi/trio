/** Turns video files into films and series, from their names and the folders they are in. */
import path from 'node:path';
import type { FolderKind, Kind } from '../fs/config.js';
import { inBrackets, normTitle, type ParsedName, parseName } from './parse-name.js';

export interface VideoFile {
  path: string;
  /** Library folder's name, then the path in it, with forward slashes. */
  rel: string;
  size: number;
  mtime: number;
  added: number;
  /** What to go by in place of its own name. */
  called?: string;
  /** How long it is, when that is known already. */
  minutes?: number;
}

interface Place {
  season: number | null;
  episode: number | null;
  episodeEnd: number | null;
  /** What to call a file without an episode number. */
  label: string | null;
}

export type GroupedFile = VideoFile & Place;

export interface Hints {
  /** Released by groups that do live-action from Asia. */
  asian: boolean;
  anime: boolean;
}

export interface Group {
  key: string;
  kind: Kind;
  series: boolean;
  /** Titles to look it up by, the best first. */
  names: string[];
  year: number | null;
  hints: Hints;
  files: GroupedFile[];
}

const ASIAN =
  /magicstar|mrhulk|\brsg\b|jptv|\bnsbc\b|\bdoa\b|dusklight|\bwendy\b|\bviki\b|kktv|hdctv|\bkzk\b|yyets|avistaz|attkc|\bfod\b|u-?next|abema|wowow|paravi|iqiyi|\byk\b|-wiki\b|tver\b|drama/i;
/** Folders whose name says nothing about what is in them. */
const SHELF =
  /^(?:movies?|films?|tv(?:[ -]?(?:shows?|series))?|shows?|series|animes?|(?:.* )?dramas?|downloads?|completed?|watch(?:ed)?|videos?|media|new|library)$|\bcollection\b|\btrilogy\b|\bpack\b/i;
const COLLECTION = /[\s._-]*\b(?:complete[\s._-]+)?(?:collection|trilogy|pack)\b/gi;
/** A folder in that of a show, and no name to find anything by. */
export const SPECIALS = /^(?:tv )?(?:specials?|sps?|ovas?|oads?|onas?|omake)$/i;
const EXTRA_FOLDER =
  /^(?:extras?|featurettes?|bonus(?: .*)?|behind the scenes|samples?|trailers?|menus?|nc|creditless|interviews?|deleted scenes|scans?|cds?|ost|attachments)$/i;
const EXTRA_FILE =
  /(?:^|[\s._[(-])(?:sample|trailer|teaser|nc ?(?:op|ed)\d*|creditless|menu ?\d*|cm ?\d+|pv ?\d+|featurette)(?:$|[\s._\])-])/i;

export const isExtra = (rel: string): boolean => {
  const parts = rel.split('/');
  const name = (parts.pop() ?? '').replace(/\.[^.]+$/, '');
  return parts.some((p) => EXTRA_FOLDER.test(p)) || EXTRA_FILE.test(name);
};

/** Dramas are live-action, though the groups that make them can have the habits of anime groups. */
export const isDrama = (rel: string): boolean =>
  /(?:^|[^a-z])(?:[jkc]-?|tv-?)?dramas?(?![a-z])/i.test(rel.split('/').slice(1).join('/'));

/** What is spoken, when the folders say so: "Japanese Drama Collection", "[TV-Japan] Show". */
export function spokenByName(rel: string): string | null {
  const says = (word: string) =>
    new RegExp(
      `\\b${word} (?:tv )?(?:dramas?|movies?|films?)\\b|[[(][^\\])]*\\b${word}\\b[^\\])]*[\\])]`,
      'i',
    );
  if (says('japan(?:ese)?').test(rel)) return 'jpn';
  return says('korean?').test(rel) ? 'kor' : null;
}

function most(list: string[]): { value: string; n: number } {
  const n = new Map<string, number>();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  const [value, times] = [...n].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return { value, n: times };
}

interface FolderInfo {
  /** Closest folder with a title of its own; null in a folder that just holds many things. */
  parsed: ParsedName | null;
  season: number | null;
  special: boolean;
}

/** What the folders above a file say about it. `dir` starts with the library folder's name. */
function readFolders(dir: string): FolderInfo {
  const [root = '', ...parts] = dir.split('/');
  let season: number | null = null;
  let special = false;
  // With a season right in it, the library folder is that of one show, and has its name.
  const only = parts.length === 1 && parseName(parts[0] ?? '', false).season !== null;
  for (const folder of only ? [...parts, root] : parts.reverse()) {
    // "Show Collection/Season 3": what has seasons is a show, not a shelf.
    const name = season === null ? folder : folder.replace(COLLECTION, '');
    if (!name.trim() || SHELF.test(name)) break;
    if (SPECIALS.test(name.trim())) {
      special = true;
      continue;
    }
    const p = parseName(name, false);
    season ??= p.season;
    special ||= p.special && !p.title;
    if (p.title && !/^(?:disc|disk|cd|dvd|vol(?:ume)?|part)\s?\d+$/i.test(p.title)) {
      return { parsed: p, season, special };
    }
  }
  return { parsed: null, season, special };
}

/** Ways to read a number that nothing else explains. The one that fits most files wins. */
const NUMBERINGS: ((
  title: string,
) => { title: string; season?: number; episode: number } | null)[] = [
  // "Pandora 1 01", "Pandora 2 01"
  (t) => {
    const m = /^(.*\D)\s(\d)(?:\s-?\s?|-)(\d{1,3})(?:v\d)?$/.exec(t);
    return m?.[1] ? { title: m[1], season: Number(m[2]), episode: Number(m[3]) } : null;
  },
  // "Show 01 Name of the episode"
  (t) => {
    const m = /^(.*?\D)\s*(\d{1,3})(?:v\d)?(?:[\s-].*)?$/.exec(t);
    return m?.[1] ? { title: m[1], episode: Number(m[2]) } : null;
  },
  // "H2 j drama 01"
  (t) => {
    const m = /^(.*\S)[\s(#-](\d{1,3})(?:v\d)?(?:[\s-].*)?$/.exec(t);
    return m?.[1] ? { title: m[1], episode: Number(m[2]) } : null;
  },
];

/** "Show 01.avi", "Show 02.avi": episodes, when only the number differs in a folder. */
function plainNumbers(names: ParsedName[]): void {
  const open = new Set(names.filter((p) => p.episode === null && p.year === null));
  const sets: { p: ParsedName; season: number | null; episode: number; title: string }[][] = [];
  for (const [i, read] of NUMBERINGS.entries()) {
    const byTitle = new Map<string, (typeof sets)[number]>();
    for (const p of open) {
      // "Show 34 (2)" is a second copy of 34.
      const m = read(p.title.replace(/\s\(\d\)?$/, ''));
      if (!m) continue;
      const title = m.title.replace(/[\s\-–_#(]+$/, '');
      const key = normTitle(title);
      if (!key) continue;
      const set = byTitle.get(key) ?? [];
      set.push({ p, title, season: m.season ?? null, episode: m.episode });
      byTitle.set(key, set);
    }
    for (const set of byTitle.values()) {
      const places = new Set(set.map((s) => `${s.season}/${s.episode}`));
      // A few doubles are second versions; many mean that the number is something else.
      if (places.size < 3 || places.size < set.length * 0.8) continue;
      if (i === 0 && new Set(set.map((s) => s.season)).size < 2) continue;
      sets.push(set);
    }
  }
  for (const set of sets.sort((a, b) => b.length - a.length)) {
    for (const { p, season, episode, title } of set) {
      if (!open.delete(p)) continue;
      Object.assign(p, { episode, title, series: true, season: p.season ?? season });
    }
  }
}

/**
 * "01.Machine.Dreams.mkv", "02.Self.Inflicted.mkv" in "Show.Complete.Series": the files have only
 * the names of the episodes, the folder has that of the show.
 */
function numberedFirst(names: ParsedName[]): void {
  const found = names.flatMap((p) => {
    const m = p.episode === null && p.year === null && /^(\d{1,3})[\s-]+\D/.exec(p.title);
    return m ? [{ p, episode: Number(m[1]) }] : [];
  });
  const numbers = new Set(found.map((f) => f.episode));
  if (numbers.size < 3 || numbers.size < found.length * 0.8) return;
  if (found.length < names.length * 0.6 || Math.max(...numbers) > numbers.size * 2) return;
  for (const { p, episode } of found) {
    Object.assign(p, { episode, title: '', altTitles: [], series: true });
  }
}

/**
 * "01 The Moss Golem.mkv" in a list of films: no title starts with "01". One that starts with
 * "10" may, so there it is only another name to find it by.
 */
function listNumbers(names: ParsedName[]): void {
  const films = names.filter((p) => p.episode === null && p.season === null);
  if (!films.some((p) => /^0\d[\s-]+\D/.test(p.title))) return;
  for (const p of films) {
    const m = /^(\d{2})[\s-]+(\D.*)$/.exec(p.title);
    if (!m?.[2]) continue;
    if (m[1]?.startsWith('0')) {
      p.title = m[2];
      p.altTitles = p.altTitles.map((t) => t.replace(/^0\d[\s-]+(?=\D)/, ''));
    } else p.altTitles.push(m[2]);
  }
}

/** "3-23 The Long Way Home.mkv" in "Season 3": the season again, the episode and its name. */
function seasonFirst(names: ParsedName[], season: number): void {
  for (const p of names) {
    const m = /^(\d{1,2})-(\d{1,3})(?=\s|$)/.exec(p.title);
    if (!m || Number(m[1]) !== season) continue;
    const place = { season, episode: Number(m[2]), episodeEnd: null };
    Object.assign(p, { ...place, title: '', altTitles: [], yearIsTitle: false, series: true });
  }
}

/** What to call a file by its name, without the tags. When it is all tags, with them: never "". */
export function labelOf(file: Pick<VideoFile, 'rel'>): string {
  const name = path.posix.basename(file.rel).replace(/\.[^.]+$/, '');
  const label = name
    .replace(/\[[^\]]*\]|\((?=[^)]*\d{3})[^)]*\)/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return label || name;
}

/** How long its episodes are: that of the one in the middle. */
function minutes(g: Group): number | undefined {
  const all = g.files.flatMap((f) => (f.minutes && f.episode !== null ? [f.minutes] : []));
  return all.sort((a, b) => a - b)[Math.floor(all.length / 2)];
}

class Groups {
  readonly byKey = new Map<string, Group>();

  constructor(
    private readonly kindOf: (f: VideoFile) => FolderKind,
    private readonly titleOf: (key: string) => number | undefined,
  ) {}

  add(
    file: VideoFile,
    series: boolean,
    allNames: string[],
    year: number | null,
    anime: boolean,
    place: Place = { season: null, episode: null, episodeEnd: null, label: null },
  ): void {
    const names = allNames.filter((n) => n);
    const first = names[0] ?? labelOf(file);
    const base = `${series ? 'series' : 'film'}:${normTitle(first) || first.toLowerCase()}`;
    const key = year ? `${base}:${year}` : base;
    let g = this.byKey.get(key);
    if (!g) {
      const kind = this.kindOf(file);
      g = {
        key,
        kind: kind !== 'auto' ? kind : anime ? 'anime' : series ? 'tv' : 'movie',
        series,
        names: [],
        year,
        hints: { asian: false, anime: false },
        files: [],
      };
      this.byKey.set(key, g);
    }
    for (const n of names.length ? names : [first]) {
      const known = g.names.some((m) => normTitle(m) === normTitle(n));
      if (g.names.length < 6 && !known) g.names.push(n);
    }
    g.hints.anime ||= anime;
    g.hints.asian ||= ASIAN.test(file.rel);
    g.files.push({ ...file, ...place });
  }

  /** "Quartet" and "Quartet (2017)" are the same when there is only one of the latter. */
  joinUndated(): Group[] {
    for (const g of [...this.byKey.values()]) {
      if (g.year) continue;
      const dated = [...this.byKey.values()].filter(
        (o) => o.year && o.key === `${g.key}:${o.year}`,
      );
      const into = dated.length === 1 ? dated[0] : undefined;
      if (!into) continue;
      // A drama, and the anime of the same name. What turns out to be the same is joined later.
      const drama = (x: Group) => x.files.some((f) => isDrama(f.rel));
      if (drama(g) && !drama(into)) continue;
      // Found to be two shows before, or not as long: the drama from 2017 beside that from 2011.
      const [a, b] = [this.titleOf(g.key), this.titleOf(into.key)];
      if (a !== undefined && b !== undefined && a !== b) continue;
      const [m, n] = [minutes(g), minutes(into)];
      if (m && n && Math.max(m / n, n / m) > 1.6) continue;
      into.files.push(...g.files);
      into.hints.asian ||= g.hints.asian;
      into.hints.anime ||= g.hints.anime;
      this.byKey.delete(g.key);
    }
    return [...this.byKey.values()];
  }
}

export function groupFiles(
  files: VideoFile[],
  kindOf: (f: VideoFile) => FolderKind = () => 'auto',
  /** The title that a group was saved as before. */
  titleOf: (key: string) => number | undefined = () => undefined,
): Group[] {
  const groups = new Groups(kindOf, titleOf);
  const byDir = new Map<string, VideoFile[]>();
  for (const f of files) {
    const dir = path.posix.dirname(f.rel);
    const list = byDir.get(dir);
    if (list) list.push(f);
    else byDir.set(dir, [f]);
  }

  for (const [dir, list] of byDir) {
    const folder = readFolders(dir);
    const own = folder.parsed;
    const ownNames = own ? [own.title, ...own.altTitles] : [];
    const parsed = list.map((file) => ({
      file,
      p: parseName(file.called ?? path.posix.basename(file.rel)),
    }));
    if (own && folder.season !== null) {
      seasonFirst(
        parsed.map(({ p }) => p),
        folder.season,
      );
    }
    // "[Group][Show][01][1080P]": which part is the title is a guess, the folder of a show knows.
    if (own && (own.series || folder.season !== null)) {
      for (const { file, p } of parsed) {
        if (p.episode === null || !inBrackets(file.called ?? path.posix.basename(file.rel)))
          continue;
        Object.assign(p, { title: '', altTitles: [], yearIsTitle: false });
      }
    }
    // Without a folder that says it is a show, they can be the films of a list.
    if (own && (own.series || folder.season !== null)) numberedFirst(parsed.map(({ p }) => p));
    plainNumbers(parsed.map(({ p }) => p));
    listNumbers(parsed.map(({ p }) => p));

    // One show in its own folder, though a few names in it may be spelled differently.
    const episodes = parsed.filter(({ p }) => p.episode !== null);
    const common = most(episodes.map(({ p }) => normTitle(p.title)));
    const oneShow = !!own && episodes.length > 0 && common.n >= episodes.length * 0.6;
    const commonName = episodes.find(({ p }) => normTitle(p.title) === common.value)?.p;

    for (const { file, p } of parsed) {
      const anime = (p.anime || own?.anime === true) && !isDrama(file.rel);
      const isEpisode = p.episode !== null || p.season !== null;
      const inShowFolder =
        !!own && (folder.season !== null || folder.special || kindOf(file) === 'tv');
      if (isEpisode || oneShow || inShowFolder) {
        const named = oneShow ? commonName : p;
        const year = named?.yearIsTitle ? named.year : own?.yearIsTitle ? own.year : null;
        const special = p.special || (folder.special && p.season === null) || p.episode === null;
        groups.add(
          file,
          true,
          // The folder often has the same show in other words, which helps to find it.
          [
            ...(isEpisode || oneShow ? [named?.title ?? '', ...(named?.altTitles ?? [])] : []),
            ...ownNames,
          ],
          year,
          anime,
          {
            season: special ? 0 : (p.season ?? folder.season),
            episode: p.episode,
            episodeEnd: p.episodeEnd,
            label: special ? labelOf(file) : null,
          },
        );
        continue;
      }
      const alone = list.length === 1;
      const names = [p.title, ...p.altTitles];
      // Of the two names, the one with a year is the one somebody took care of.
      if (own && alone && (!p.title || (!p.year && own.year))) {
        groups.add(file, false, [...ownNames, ...names], own.year, anime);
      } else {
        const year = p.year ?? (alone ? (own?.year ?? null) : null);
        groups.add(file, false, [...names, ...(alone ? ownNames : [])], year, anime);
      }
    }
  }
  return groups.joinUndated();
}
