/** Finds out what a title is, from what its files are called. */
import type { Kind } from '../fs/config.js';
import type { Hints } from '../scan/group.js';
import { normTitle } from '../scan/parse-name.js';
import type { AniList } from './anilist.js';
import type { Cinemeta } from './cinemeta.js';
import { linkedId, type MyAnimeList } from './myanimelist.js';
import type { MyDramaList } from './mydramalist.js';
import type { Tmdb } from './tmdb.js';
import type { TvMaze } from './tvmaze.js';
import { type Details, type Hit, type Person, type Source, SourceError, yearOf } from './types.js';
import type { Wikidata } from './wikidata.js';

export interface Wanted {
  names: string[];
  year: number | null;
  series: boolean;
  kind: Kind;
  /** The user said what kind it is. */
  kindFixed: boolean;
  hints: Hints;
  seasons: number[];
  /** The highest episode number of the first season; null when the files have none. */
  lastEpisode: number | null;
  /** The highest episode number of every season in the files: [season, episode]. */
  lasts?: [number, number][];
  /** What is spoken in the files, as they say it ("jpn"); null when they don't. */
  spoken?: string | null;
  /** How long an episode in the files is; null when that isn't known. */
  minutes?: number | null;
  /** The folders say that it is a drama: people, not drawings. */
  drama?: boolean;
}

export interface Sources {
  tmdb: Tmdb;
  tvmaze: TvMaze;
  anilist: AniList;
  wikidata: Wikidata;
  cinemeta: Cinemeta;
  mydramalist: MyDramaList;
  myanimelist: MyAnimeList;
}

export interface Match {
  details: Details;
  /** Not sure enough to say nothing about it. */
  unsure: boolean;
}

export interface Scored {
  hit: Hit;
  score: number;
}

/** Spellings of the same Japanese sounds: "Ohoku"/"Ooku", "wo"/"o", "Shinjiteiru"/"shinjite iru". */
const sounds = (s: string) =>
  normTitle(s)
    .replace(/\bwo\b/g, 'o')
    .replace(/\bhe\b/g, 'e')
    .replace(/ou|oo|oh(?=[^aeiou]|$)/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/[^\p{L}\p{N}]/gu, '');

const pairs = (s: string) => {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const p = s.slice(i, i + 2);
    out.set(p, (out.get(p) ?? 0) + 1);
  }
  return out;
};

const article = (s: string) => /^(?:the|an?) /i.exec(s.trim())?.[0].toLowerCase() ?? '';

/** 1 = the same title, 0 = nothing alike. */
export function similarity(a: string, b: string): number {
  const [x, y] = [normTitle(a), normTitle(b)];
  if (!x || !y) return 0;
  // "Profit" is "Profit" before it is "The Profit".
  if (x === y) return article(a) === article(b) ? 1 : 0.98;
  // Files often leave out what comes after the colon. One word is too little to go by.
  const main = /^(.+?):\s/.exec(b)?.[1];
  if (main && x.includes(' ') && normTitle(main) === x) return SUBTITLED;
  const [p, q] = [sounds(a), sounds(b)];
  if (p && p === q) return 0.97;
  if (p.length < 2 || q.length < 2) return 0;
  const [m, n] = [pairs(p), pairs(q)];
  let same = 0;
  for (const [k, v] of m) same += Math.min(v, n.get(k) ?? 0);
  const alike = (2 * same) / (p.length + q.length - 2);
  // "Ooku" and "Ooku: The Inner Chambers": one is the start of the other, which counts for something.
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  const starts = short.length >= 4 && long.startsWith(`${short} `);
  // The end of a long name, or its own letters behind what kind of show it is: that is no accident.
  const words = short.split(' ').length;
  const own = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{4}/u.test(
    short,
  );
  if (long.endsWith(` ${short}`) && (words >= 4 || own)) return 0.92;
  return Math.min(0.94, starts ? Math.max(alike, 0.8) : alike);
}

/** Where a language is spoken, as far as it tells shows of the same name apart. */
const SPOKEN: Record<string, string[]> = {
  ...{ jpn: ['JP'], kor: ['KR'], tha: ['TH'] },
  ...{ chi: ['CN', 'TW', 'HK', 'SG'], zho: ['CN', 'TW', 'HK', 'SG'] },
};
/** Whether it is from where the language of the files is spoken; null when there is no telling. */
function fitsSpoken(w: Wanted, countries: string[]): boolean | null {
  const from = SPOKEN[w.spoken ?? ''];
  return from && countries.length ? countries.some((c) => from.includes(c)) : null;
}

const ASIA = new Set(['JP', 'KR', 'CN', 'TW', 'HK', 'TH', 'SG', 'PH', 'VN', 'ID', 'MY']);

export function score(w: Wanted, hit: Hit): number {
  // Something known by this name goes before something that is also called it.
  const theirs: [string, number][] = [
    [hit.title, 0],
    [hit.original ?? '', 0],
    ...hit.alts.map((a): [string, number] => [a, 0.015]),
  ];
  let best = 0;
  w.names.forEach((n, i) => {
    // The first name is the best one; the others count a little less.
    for (const [t, less] of theirs) {
      best = Math.max(best, similarity(n, t) - less - (i ? 0.02 : 0));
    }
  });
  // By a name we aren’t told, but from the right year: better than a name that only looks alike.
  if (hit.foundFirst && w.year && w.year === hit.year) best = Math.max(best, 0.75);
  // It can't be on the drive before it exists.
  if (hit.year && hit.year > new Date().getFullYear()) best -= 0.4;
  if (w.year && hit.year) {
    const off = Math.abs(w.year - hit.year);
    best += off === 0 ? 0.08 : off === 1 ? 0 : -0.3;
  }
  if (w.hints.asian) {
    if (hit.countries.some((c) => ASIA.has(c))) best += 0.05;
    else if (hit.countries.length) best -= 0.15;
    // These groups do live-action, and many of those have an anime of the same name.
    if (hit.anime && !w.hints.anime) best -= 0.1;
  }
  if (w.drama && hit.anime) best -= 0.3;
  const fits = fitsSpoken(w, hit.countries);
  const exact = !!w.year && w.year === hit.year;
  if (fits && (exact || !w.year)) best += 0.05;
  // Another country in Asia has a show of its own by that name. American ones can be in Japanese,
  // and the year says more than all of it.
  else if (fits === false && !exact) best -= hit.countries.some((c) => ASIA.has(c)) ? 0.3 : 0.08;
  if (w.kind === 'anime') best += hit.anime ? 0.05 : -0.15;
  else if (w.kindFixed && hit.anime) best -= 0.15;
  return best;
}

const SURE = 0.9;
const MAYBE = 0.68;
const SUBTITLED = 0.9;

const SYLLABLES =
  /^(?:(?:[kgnhbpmr]y|sh|ch|ts|[kgsztjdnhfbpmyrw])?[aiueo]|n(?![aiueoy])|([kstpc])(?=\1|ch)|-)+$/;

/** Reads like Japanese in our letters: "Okusama wa Majo". */
export function isRomaji(name: string): boolean {
  const words = name
    .toLowerCase()
    .replace(/[^a-z\s-]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 1 && words.filter((x) => SYLLABLES.test(x)).length >= words.length * 0.8;
}

/** An anime of 20 minutes is not what is in files of 45. */
const otherLength = (w: Wanted, runtime: number | null, times = 1.6) =>
  !!runtime && !!w.minutes && Math.max(runtime / w.minutes, w.minutes / runtime) > times;
const wrongAnime = (w: Wanted, d: Details) =>
  d.anime && !w.kindFixed && (!!w.drama || otherLength(w, d.runtime));

/**
 * The source found it by a name it doesn't tell us. That is right when all the rest fits: the
 * year, the country, and room for the episodes that are there (a drama and an anime of the same
 * name can be from the same year).
 */
function restFits(w: Wanted, hit: Hit, d: Details): boolean {
  if (!hit.foundFirst || !w.year || w.year !== d.year) return false;
  if (!d.countries.includes('JP') || !w.names.some(isRomaji)) return false;
  if (d.anime !== (w.kind === 'anime')) return false;
  if (!w.series) return true;
  const known = d.episodes.filter((e) => e.season === 1).length;
  return w.lastEpisode !== null && w.lastEpisode <= known;
}

/** The best results first, each once. */
export function rank(w: Wanted, hits: Hit[]): Scored[] {
  const byId = new Map<string, Scored>();
  for (const hit of hits) {
    const s = score(w, hit);
    const key = `${hit.source}:${hit.id}`;
    if (s > (byId.get(key)?.score ?? Number.NEGATIVE_INFINITY)) byId.set(key, { hit, score: s });
  }
  // The order of the sources themselves (how well known it is) decides between equals.
  return [...byId.values()].sort((a, b) => b.score - a.score);
}

async function searchIn(source: Source, w: Wanted): Promise<Scored[]> {
  let hits: Hit[] = [];
  let ranked: Scored[] = [];
  for (const name of w.names.slice(0, 4)) {
    hits = [...hits, ...(await source.search(name, w.series, w.year))];
    ranked = rank(w, hits);
    if ((ranked[0]?.score ?? 0) >= SURE) return ranked;
  }
  if (!source.otherNames) return ranked;
  // It was found by a name the results don't show: "Hanayome to Papa" is "Bride and Father" there.
  const checked = new Map<string, Hit>();
  // Another year is another film, whatever it is called: that saves asking.
  const near = hits.filter((h) => !w.year || !h.year || Math.abs(w.year - h.year) <= 1);
  for (const hit of near.slice(0, 3)) {
    const alts = await source.otherNames(hit.id, w.series);
    checked.set(hit.id, { ...hit, alts: [...hit.alts, ...alts] });
  }
  return rank(
    w,
    hits.map((h) => checked.get(h.id) ?? h),
  );
}

async function signposts(s: Sources, w: Wanted): Promise<Details | null> {
  for (const name of w.names.slice(0, 3)) {
    if (name.length < 4) continue;
    for (const p of await s.wikidata.find(name, w.series)) {
      if (w.year && p.year && Math.abs(w.year - p.year) > 1) continue;
      if (p.source === 'tmdb' && !s.tmdb.ready) continue;
      const source = s[p.source];
      const found = await source.details(p.id, w.series, w.seasons);
      if (found && wrongAnime(w, found)) continue;
      // "Skygrid 23 Part III" is also a name of all parts together, which leads to the first.
      const part = /\bpart [iv]+$/i.exec(name)?.[0];
      const titles = [found?.title, found?.original].map((t) => normTitle(t ?? ''));
      if (part && !titles.some((t) => t.includes(normTitle(part)))) continue;
      if (!found || (w.year && found.year && Math.abs(w.year - found.year) > 1)) continue;
      return { ...found, alts: [...found.alts, ...p.names, name] };
    }
  }
  return null;
}

/** An anime's own page comes from AniList, its episodes and large pictures from the others. */
export async function withAniList(
  s: Sources,
  w: Pick<Wanted, 'names' | 'series'>,
  base: Details,
): Promise<Details> {
  // The user looked there for what AniList doesn't have.
  if (base.source === 'myanimelist') return base;
  const names = [base.original, base.title, ...w.names, ...base.alts.slice(0, 4)].filter(
    (n): n is string => !!n,
  );
  const wanted: Wanted = {
    ...w,
    names,
    year: base.year,
    kind: 'anime',
    kindFixed: true,
    hints: { asian: false, anime: true },
    seasons: [],
    lastEpisode: null,
  };
  for (const q of names.slice(0, 2)) {
    const best = rank(wanted, await s.anilist.search(q, w.series))[0];
    if (!best || best.score < SURE) continue;
    const a = await s.anilist.details(best.hit.id);
    if (!a) continue;
    return {
      ...base,
      original: base.original ?? a.original,
      alts: [...new Set([...base.alts, ...a.alts, a.title])],
      overview: base.overview ?? a.overview,
      rating: a.rating ?? base.rating,
      runtime: base.runtime ?? a.runtime,
      genres: a.genres.length ? a.genres : base.genres,
      network: a.network ?? base.network,
      people: a.people.length ? a.people : base.people,
      poster: base.poster ?? a.poster,
      backdrop: base.backdrop ?? a.backdrop,
    };
  }
  return base;
}

const facesOf = (people: Person[]) => people.filter((p) => p.img && !p.crew).length;

/** Films and series from Asia get the faces of their cast, and whatever else was missing. */
export async function withMyDramaList(
  s: Sources,
  w: Pick<Wanted, 'names' | 'series'>,
  base: Details,
): Promise<Details> {
  const site = s.mydramalist;
  if (base.source === 'mydramalist') {
    return base.series && !base.episodes.length
      ? { ...base, episodes: await site.episodes(base.id) }
      : base;
  }
  const faces = facesOf(base.people);
  // Of films it also knows which aren't for every moment.
  if (base.anime || (base.series && faces >= 8) || !base.countries.some((c) => ASIA.has(c)))
    return base;
  const names = [base.original, base.title, ...w.names, ...base.alts].filter(
    (n): n is string => !!n,
  );
  const wanted: Wanted = {
    ...{ ...w, names: [...new Set(names)].slice(0, 8), year: base.year, kindFixed: false },
    ...{ kind: base.series ? 'tv' : 'movie', hints: { asian: true, anime: false } },
    ...{ seasons: [], lastEpisode: null },
  };
  try {
    const best = (await searchIn(site, wanted))[0];
    if (!best || best.score < SURE) return base;
    const d = await site.details(best.hit.id, base.series);
    if (!d) return base;
    return {
      ...base,
      adult: !!(base.adult || d.adult),
      original: base.original ?? d.original,
      alts: [...new Set([...base.alts, d.title, ...d.alts])],
      overview: base.overview ?? d.overview,
      rating: base.rating ?? d.rating,
      runtime: base.runtime ?? d.runtime,
      genres: base.genres.length ? base.genres : d.genres,
      network: base.network ?? d.network,
      people: facesOf(d.people) > faces ? d.people : base.people,
      poster: base.poster ?? d.poster,
      episodes:
        base.series && !base.episodes.length ? await site.episodes(best.hit.id) : base.episodes,
    };
  } catch (err) {
    // It is only an extra: what was found is good without it.
    if (err instanceof SourceError) return base;
    throw err;
  }
}

/** Episodes for an anime that was only found on AniList. */
async function withEpisodes(s: Sources, w: Wanted, a: Details): Promise<Details> {
  const wanted = {
    ...w,
    names: [...new Set([a.title, ...a.alts.slice(0, 2), ...w.names])],
    year: a.year,
  };
  for (const source of s.tmdb.ready ? [s.tmdb, s.tvmaze] : [s.tvmaze]) {
    const best = (await searchIn(source, wanted))[0];
    if (!best || best.score < SURE || !best.hit.anime) continue;
    const d = await source.details(best.hit.id, w.series, w.seasons);
    if (d) return { ...a, episodes: d.episodes, backdrop: d.backdrop ?? a.backdrop };
  }
  return a;
}

/**
 * "Zéphyra Storm Harbor - S09E01": the season has a name of its own, and the show has only the
 * start of it. So few words are little to go by: the season must be there, in the right years and
 * with as many episodes.
 */
async function seasonOfShow(s: Sources, w: Wanted): Promise<Match | null> {
  const { year, lasts = [] } = w;
  if (!w.series || !year || !lasts.length || lasts.some(([season]) => season < 2)) return null;
  const words = (w.names[0] ?? '').split(/\s+/);
  const starts = words
    .map((_, i) =>
      words
        .slice(0, i)
        .join(' ')
        .replace(/[\s\p{P}]+$/u, ''),
    )
    .filter((n) => normTitle(n).length >= 4)
    .slice(0, 5)
    .reverse();

  const fits = (d: Details): boolean => {
    if (!d.year || year < d.year || wrongAnime(w, d)) return false;
    const seasons = lasts.map(([season, last]) => {
      const list = d.episodes.filter((e) => e.season === season);
      return { last, known: Math.max(0, ...list.map((e) => e.episode)), list };
    });
    if (seasons.some((x) => x.last > x.known)) return false;
    const aired = seasons.flatMap((x) => x.list.flatMap((e) => yearOf(e.air) ?? []));
    if (!aired.length || year > Math.max(...aired) + 1) return false;
    // The year can be that of the first of several seasons, but then the numbers must be the same.
    return seasons.every((x) => x.last === x.known) || year >= Math.min(...aired) - 1;
  };

  const sources: Source[] = [...(s.tmdb.ready ? [s.tmdb] : []), s.tvmaze, s.cinemeta];
  for (const name of new Set(starts)) {
    for (const source of sources) {
      const hits = (await source.search(name, true, null)).filter(
        (h) => similarity(name, h.title) >= 0.97,
      );
      for (const hit of hits.slice(0, 3)) {
        const d = await source.details(hit.id, true, w.seasons);
        if (!d || !fits(d)) continue;
        // Its other names and people are looked up by the name of the show, not of the season.
        const show = { ...w, names: [name] };
        const details = d.anime ? await withAniList(s, show, d) : await withMyDramaList(s, show, d);
        return { details, unsure: false };
      }
    }
  }
  return null;
}

export async function findMatch(s: Sources, wanted: Wanted): Promise<Match | null> {
  const found = await findByName(s, wanted);
  if (found && !found.unsure) return found;
  return (await seasonOfShow(s, wanted)) ?? found;
}

async function findByName(s: Sources, wanted: Wanted): Promise<Match | null> {
  const live = (w: Wanted): Wanted => ({
    ...{ ...w, kind: w.series ? 'tv' : 'movie', hints: { ...w.hints, anime: false } },
  });
  const guessed = wanted.kind === 'anime' && !wanted.kindFixed;
  if (guessed && wanted.drama) return lookUp(s, live(wanted));
  const found = await lookUp(s, wanted);
  if (!guessed || (found && !found.unsure)) return found;
  // It only looked like anime: a checksum in the name is all it takes.
  const other = await lookUp(s, live(wanted));
  return found && (!other || other.unsure) ? found : other;
}

async function lookUp(s: Sources, w: Wanted): Promise<Match | null> {
  const sources: Source[] = [];
  if (s.tmdb.ready) sources.push(s.tmdb);
  if (w.series) sources.push(s.tvmaze);
  // For anime AniList goes first. What sounds Asian is best known by MyDramaList.
  const asian = w.hints.asian || w.names.some(isRomaji);
  if (w.kind !== 'anime') {
    sources.push(...(asian ? [s.mydramalist, s.cinemeta] : [s.cinemeta, s.mydramalist]));
  }

  const firstSeason = (list: Details['episodes']) => list.filter((e) => e.season === 1).length;
  const lengthOf = async (source: Source, id: string) => {
    if (source === s.mydramalist) {
      return { episodes: firstSeason(await s.mydramalist.episodes(id)), runtime: null };
    }
    const d = await source.details(id, true, [1]);
    return { episodes: firstSeason(d?.episodes ?? []), runtime: d?.runtime ?? null };
  };
  let maybe: { scored: Scored; source: Source; fits: boolean } | null = null;
  /** The years of everything found that has the very same name. */
  const namesakes = new Set<number | null>();
  const complete = async (d: Details, unsure: boolean): Promise<Match> => ({
    details:
      d.anime && d.source !== 'anilist'
        ? await withAniList(s, w, d)
        : await withMyDramaList(s, w, d),
    unsure,
  });

  const ask = async (source: Source): Promise<Match | null> => {
    const ranked = await searchIn(source, w);
    let first = ranked[0];
    if (!first) return null;
    let sure = first.score;
    let fitsButYear = false;
    const named = (h: Hit) => similarity(w.names[0] ?? '', h.title) >= 0.97;
    for (const { hit } of ranked) if (named(hit)) namesakes.add(hit.year);
    if (sure >= MAYBE) {
      // Several of the same name. The number of episodes can tell them apart.
      const alike = w.year ? [] : ranked.filter((x) => sure - x.score < 0.01).slice(0, 4);
      // Without a year it is an empty entry, or not made yet.
      const dated = alike.filter((x) => x.hit.year);
      const twins = dated.length ? dated : alike;
      let twin = twins.length > 1;
      first = twins[0] ?? first;
      if (twin && w.series && w.lastEpisode) {
        const long = await Promise.all(twins.map((x) => lengthOf(source, x.hit.id)));
        const known = long.every((l) => l.episodes > 0);
        const right = twins.filter((_, i) => known && long[i]?.episodes === w.lastEpisode);
        // As many episodes, but only one of them is as long.
        const left = twins.filter((_, i) => !otherLength(w, long[i]?.runtime ?? null));
        const one = right.length === 1 ? right[0] : left.length === 1 ? left[0] : undefined;
        if (one) [first, twin] = [one, false];
      }
      const second = ranked.find((x) => x !== first);
      const d = await source.details(first.hit.id, w.series, w.seasons);
      const all = d && {
        ...d,
        alts: [first.hit.title, ...first.hit.alts, ...d.alts],
        // Its page can have the year it came to America. That of the results is the first one.
        year: w.year && w.year === first.hit.year ? w.year : d.year,
      };
      if (all) {
        // Its page has more names, and says where it is from and that it is anime.
        const { foundFirst } = first.hit;
        const known = score(w, foundFirst ? { ...all, foundFirst } : all);
        const year = !!w.year && w.year === all.year;
        const fits = fitsSpoken(w, all.countries);
        const same = !!w.lastEpisode && w.lastEpisode === firstSeason(all.episodes);
        // Only the year is off, which people get wrong: fine when nothing else has this name.
        fitsButYear = !!w.year && same && fits !== false && named(first.hit);
        // A name that wasn't in the results needs something else that fits.
        if (known > sure && (year || fits || same)) sure = known;
        else if (source === s.cinemeta) sure = Math.min(sure, known);
        // Much the same name, the same year and the same language, and nothing else like it.
        const only = !second || second.hit.year !== all.year || first.score - second.score > 0.1;
        if (year && fits && only && (!w.series || same) && first.score >= 0.82)
          sure = Math.max(sure, SURE);
      }
      // More episodes than the anime has: the drama of the same name.
      if (all?.anime && w.kind !== 'anime' && (w.lastEpisode ?? 0) > all.episodes.length) {
        sure = Math.min(sure, MAYBE);
      }
      if (all && wrongAnime(w, all)) sure = Math.min(sure, MAYBE);
      // Only much the same name, and not as long: "Meguru", 3 minutes, is no "Meguru Mirai".
      if (all && w.series && otherLength(w, all.runtime, 1.5)) {
        const theirs = [all.title, all.original ?? '', ...all.alts];
        const same = w.names.some((n) => theirs.some((t) => similarity(n, t) >= 0.97));
        if (!same) sure = Math.min(sure, MAYBE);
      }
      if (all && sure >= SURE) {
        // A title the user can read, when the files have one too.
        const read = /\p{Script=Latin}/u;
        const title =
          !read.test(all.title) && read.test(w.names[0] ?? '') && read.test(first.hit.title)
            ? { title: first.hit.title, original: all.original ?? all.title }
            : {};
        return complete({ ...all, ...title }, twin);
      }
    }
    if (sure >= MAYBE && sure > (maybe?.scored.score ?? 0)) {
      maybe = { scored: { ...first, score: sure }, source, fits: fitsButYear };
    }
    return null;
  };
  let late: SourceError | null = null;
  let oneSeason: Match | null = null;
  for (const source of sources) {
    try {
      const found = await ask(source);
      if (found) return found;
    } catch (err) {
      // It is made for people, not for programs: the others must do without it when it is away.
      if (source !== s.mydramalist || !(err instanceof SourceError)) throw err;
      late = err;
    }
  }

  const pointed = await signposts(s, w);
  if (pointed) return complete(pointed, false);

  // AniList is slow to ask, so only for what may be anime. Films get a chance without a TMDB key.
  if (w.kind === 'anime' || (!w.series && !s.tmdb.ready && !w.hints.asian)) {
    const [best, next] = await searchIn(s.anilist, w);
    // Without a sign that it is anime, only the very same name and year will do.
    const enough = w.kind === 'anime' ? SURE : 1.05;
    if (best && best.score >= enough) {
      const d = await s.anilist.details(best.hit.id);
      // Several can have the same words before the colon.
      const unsure = !w.year && best.score < 0.96 && !!next && best.score - next.score < 0.01;
      if (d && !wrongAnime(w, d)) {
        const found = { details: w.series ? await withEpisodes(s, w, d) : d, unsure };
        // There every season is a title of its own. For all of them together another may be better.
        if (w.seasons.length < 2 || found.details.episodes.length) return found;
        oneSeason = { ...found, unsure: true };
      }
    }
    if (w.kind === 'anime' && best && best.score >= MAYBE && !maybe) {
      maybe = { scored: best, source: s.anilist, fits: false };
    }
  }

  if (w.kind === 'anime') {
    const found = await ask(s.cinemeta);
    if (found) return found;
  }

  if (maybe) {
    const d = await maybe.source.details(maybe.scored.hit.id, w.series, w.seasons);
    const fits = maybe.fits && namesakes.size === 1;
    if (d) return complete(d, !fits && !restFits(w, maybe.scored.hit, d));
  }
  if (oneSeason) return oneSeason;
  // It may well be there: better to ask again later than to say there is nothing.
  if (late) throw late;
  return null;
}

/** For "Fix match": everything the sources find for what the user typed, the likeliest first. */
export async function candidates(
  s: Sources,
  query: string,
  series: boolean,
  year: number | null,
): Promise<{ hits: Hit[]; failed: string[] }> {
  // A link says exactly which one.
  const sources: Source[] = linkedId(query)
    ? [s.myanimelist]
    : [
        ...(s.tmdb.ready ? [s.tmdb] : []),
        ...(series ? [s.tvmaze] : []),
        ...[s.cinemeta, s.mydramalist, s.anilist, s.myanimelist],
      ];
  const failed: string[] = [];
  const lists = await Promise.all(
    sources.map((x) =>
      x.search(query, series, year).catch((err: Error) => {
        failed.push(err.message);
        return [] as Hit[];
      }),
    ),
  );
  const wanted: Wanted = {
    ...{ names: [query], year, series, kind: series ? 'tv' : 'movie', kindFixed: false },
    ...{ hints: { asian: false, anime: false }, seasons: [], lastEpisode: null },
  };
  // A year the user typed says more than one from a file name.
  const likely = (x: Scored) => x.score + (year && x.hit.year === year ? 0.4 : 0);
  const best = (list: Scored[]) => list.sort((a, b) => likely(b) - likely(a));
  // The best of each: one that finds a lot doesn't push the others out.
  const kept = lists.flatMap((l) => best(rank(wanted, l)).slice(0, 8));
  return { hits: best(kept).map((x) => x.hit), failed };
}
