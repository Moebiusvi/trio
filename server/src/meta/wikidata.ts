/**
 * Wikidata knows Japanese and Chinese titles in Latin letters that the film databases can't find
 * ("Osozaki no Himawari"), and what the same thing is called there. Only used as a signpost.
 */
import { normTitle } from '../scan/parse-name.js';
import { adultGenre } from './adult.js';
import { Http } from './http.js';
import type { FetchLike, SourceName } from './types.js';

const API = 'https://www.wikidata.org/w/api.php?format=json&formatversion=2';
/** Properties holding the number of a series or film elsewhere. */
const TMDB_TV = 'P4983';
const TMDB_MOVIE = 'P4947';
const TVMAZE = 'P8600';
const IMDB = 'P345';
const ORIGINAL_TITLE = 'P1476';
const GENRE = 'P136';
/** Answers one question about many things at once. */
const QUERY = 'https://query.wikidata.org/sparql';

interface Entity {
  id: string;
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
}

export interface Signpost {
  source: SourceName;
  id: string;
  year: number | null;
  names: string[];
}

interface Known {
  original: string | null;
  names: string[];
  adult: boolean;
}

export class Wikidata {
  private readonly http: Http;

  constructor(fetchImpl?: FetchLike) {
    this.http = new Http('Wikidata', 250, fetchImpl);
  }

  private readonly known = new Map<string, Known>();

  /**
   * What something with this IMDb number is called, there and elsewhere. `extra`: it is only nice
   * to have, so not worth waiting for when Wikidata is busy.
   */
  async namesOf(imdb: string, extra = false): Promise<Known> {
    const before = this.known.get(imdb);
    if (before) return before;
    const none = { original: null, names: [], adult: false };
    if (extra && this.http.resting) return none;
    try {
      const found = await this.http.json<{ query?: { search?: { title: string }[] } }>(
        `${API}&action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(`haswbstatement:${IMDB}=${imdb}`)}`,
      );
      const id = found?.query?.search?.[0]?.title;
      if (!id) return none;
      const data = await this.http.json<{ entities?: Record<string, Entity> }>(
        `${API}&action=wbgetentities&props=claims|labels|aliases&languages=en|ja|zh|ko|th&ids=${id}`,
      );
      const e = data?.entities?.[id];
      const title = e?.claims?.[ORIGINAL_TITLE]?.[0]?.mainsnak?.datavalue?.value as
        | { text?: string }
        | undefined;
      const names = [...Object.values(e?.labels ?? {}), ...Object.values(e?.aliases ?? {}).flat()];
      const adult = !!e?.claims?.[GENRE]?.some((c) =>
        adultGenre((c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id ?? ''),
      );
      const all = {
        original: title?.text ?? null,
        names: [...new Set(names.map((n) => n.value))],
        adult,
      };
      if (this.known.size > 500) this.known.clear();
      this.known.set(imdb, all);
      return all;
    } catch {
      // Only an extra: what was found is found without it.
      return none;
    }
  }

  /**
   * The same for many films at once. Those it doesn't know are left out; null when it gave no
   * answer, so it has to be asked again.
   */
  async labelsOf(imdbs: readonly string[]): Promise<Map<string, Known> | null> {
    const ids = imdbs.filter((id) => /^tt\d+$/.test(id)).map((id) => `"${id}"`);
    if (!ids.length) return new Map();
    const query = `SELECT DISTINCT ?imdb ?kind ?value WHERE {
      VALUES ?imdb { ${ids.join(' ')} }
      ?film wdt:${IMDB} ?imdb.
      { ?film wdt:${GENRE} ?value. BIND("genre" AS ?kind) }
      UNION { ?film wdt:${ORIGINAL_TITLE} ?value. BIND("original" AS ?kind) }
      UNION { ?film rdfs:label|skos:altLabel ?value. BIND("name" AS ?kind)
        FILTER(LANG(?value) IN ("en", "ja", "zh", "ko", "th")) }
    }`;
    type Cell = { value: string };
    const data = await this.http.json<{
      results?: { bindings?: { imdb: Cell; kind: Cell; value: Cell }[] };
    }>(QUERY, {
      method: 'POST',
      headers: { Accept: 'application/sparql-results+json' },
      body: new URLSearchParams({ query }),
    });
    const rows = data?.results?.bindings;
    if (!rows) return null;
    const all = new Map<string, Known>();
    for (const { imdb, kind, value } of rows) {
      const of = all.get(imdb.value) ?? { original: null, names: [], adult: false };
      all.set(imdb.value, of);
      if (kind.value === 'genre') of.adult ||= adultGenre(value.value.split('/').at(-1) ?? '');
      else if (kind.value === 'original') of.original ??= value.value;
      else if (!of.names.includes(value.value)) of.names.push(value.value);
    }
    return all;
  }

  /** Places where something with exactly this name can be found. */
  async find(name: string, series: boolean): Promise<Signpost[]> {
    const found = await this.http.json<{
      search?: { id: string; label?: string; match?: { text: string } }[];
    }>(
      `${API}&action=wbsearchentities&language=en&type=item&limit=8&search=${encodeURIComponent(name)}`,
    );
    const ids = (found?.search ?? [])
      .filter((s) => [s.label, s.match?.text].some((t) => t && normTitle(t) === normTitle(name)))
      .map((s) => s.id);
    if (!ids.length) return this.findInAnyLanguage(name, series);
    const data = await this.http.json<{ entities?: Record<string, Entity> }>(
      `${API}&action=wbgetentities&props=claims|labels&languages=en|ja|zh|ko&ids=${ids.join('|')}`,
    );
    return this.signpostsOf(Object.values(data?.entities ?? {}), series);
  }

  /** "Zéphyra Filmen - Vi Ses Igen" is "Zéphyra – Filmen: Vi ses igen!" in Swedish there. */
  private async findInAnyLanguage(name: string, series: boolean): Promise<Signpost[]> {
    const wanted = normTitle(name);
    // One or two words are the name of too many things.
    if (wanted.split(' ').length < 3) return [];
    const words = name.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    const found = await this.http.json<{ query?: { search?: { title: string }[] } }>(
      `${API}&action=query&list=search&srlimit=5&srsearch=${encodeURIComponent(words)}`,
    );
    const ids = (found?.query?.search ?? []).map((s) => s.title);
    if (!ids.length) return [];
    const data = await this.http.json<{ entities?: Record<string, Entity> }>(
      `${API}&action=wbgetentities&props=claims|labels|aliases&ids=${ids.join('|')}`,
    );
    // "Mira Molndotter animerad": the last word says which one, when only one has them all.
    const fits = (n: string) =>
      n === wanted || (ids.length === 1 && n.includes(' ') && wanted.startsWith(`${n} `));
    const same = Object.values(data?.entities ?? {}).filter((e) =>
      [...Object.values(e.labels ?? {}), ...Object.values(e.aliases ?? {}).flat()].some((n) =>
        fits(normTitle(n.value)),
      ),
    );
    return this.signpostsOf(same, series);
  }

  private signpostsOf(entities: Entity[], series: boolean): Signpost[] {
    return entities.flatMap((e) => {
      const value = (p: string) => e.claims?.[p]?.[0]?.mainsnak?.datavalue?.value;
      const time = (value('P580') ?? value('P577')) as { time?: string } | undefined;
      const year = Number(time?.time?.slice(1, 5)) || null;
      const names = ['en', 'ja', 'zh', 'ko'].flatMap((l) => e.labels?.[l]?.value ?? []);
      const to = (source: SourceName, p: string): Signpost[] => {
        const id = value(p);
        return typeof id === 'string' && /^(?:tt)?\d+$/.test(id)
          ? [{ source, id, year, names }]
          : [];
      };
      return [
        ...(series ? [...to('tmdb', TMDB_TV), ...to('tvmaze', TVMAZE)] : to('tmdb', TMDB_MOVIE)),
        ...to('cinemeta', IMDB),
      ];
    });
  }
}
