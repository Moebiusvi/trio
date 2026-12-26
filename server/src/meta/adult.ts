/** Tells films that aren't for every moment: what the sources call them, and else their own words. */

/** Genres on Wikidata: pornographic, erotic, erotic drama, pink, softcore, Roman Porno and so on. */
const WIKIDATA = new Set(
  'Q185529 Q599558 Q116456830 Q1194365 Q172067 Q128145358 Q2275499 Q2000136 Q2292320 Q92162007 Q11237516'.split(
    ' ',
  ),
);
export const adultGenre = (id: string): boolean => WIKIDATA.has(id);

/** Genres and tags on MyDramaList. */
export const adultTag = (tag: string): boolean =>
  /^(?:mature|pink film|erotic|extreme sexual content|prolonged nudity|bdsm)$/i.test(tag.trim());

const TITLE =
  /\b(?:pinku|erotic\w*|porno?\w*|softcore|hentai|zenra|jukujo|boobs?|busty|bondage|aroused|orgasms?|sex slaves?|nymphomaniac|[f-p] cup|big tits|emm?anuelle|(?:wife|wives) next door|immoral wife)\b|無修正|ロマンポルノ|巨乳|熟女|全裸|官能/i;
const STORY =
  /\b(?:pinku|pink film|roman porno|softcore|erotica?|sado-?masochis\w*|sex slaves?|nymphomaniac)\b|\bS&M\b|\bsexually (?:tortur|dominat|enslav|humiliat)\w*|\bpleasures? of sex\b|\bsexual (?:pleasures?|fantas\w+|awakening|adventures?)\b/i;

export const adultWords = (names: readonly string[], overview: string | null): boolean =>
  names.some((n) => TITLE.test(n.replace(/(?<=[a-z])(?=[A-Z])/g, ' '))) ||
  STORY.test(overview ?? '');

/** They made pink films and Roman Porno, and hardly anything else that is this short. */
const MAKERS = new Set(
  `Atsushi Fujiura, Shinichi Shiratori, Yoshihiro Kawasaki, Takashi Kanno, Masaru Konuma,
  Noboru Tanaka, Tatsumi Kumashiro, Chusei Sone, Shogoro Nishimura, Koyu Ohara, Akira Kato,
  Isao Hayashi, Katsuhiko Fujii, Naosuke Kurosawa, Nobuyuki Saito, Hidehiro Ito, Mamoru Watanabe,
  Giichi Nishihara, Genji Nakamura, Hisayasu Sato, Toshiki Sato, Kazuhiro Sano, Yutaka Ikejima,
  Yoshikazu Kato, Kohei Taniguchi, Mitsuru Meike, Tetsuya Takehora, Satoru Kobayashi, Kan Mukai,
  Shinya Yamamoto, Kinya Ogawa, Sachi Hamano, Yumi Yoshiyuki, Rei Sakamoto, Minoru Kunizawa,
  Daisuke Goto, Naoyuki Tomomatsu`
    .split(',')
    .map(maker),
);

/** The same for "Katô Yoshikazu" and "Yoshikazu Kato". */
function maker(name: string): string {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return plain.trim().split(/\s+/).sort().join(' ');
}

/**
 * Pink films that no source calls that. They are short, and in the years of Roman Porno next to no
 * other Japanese film was.
 */
export function pinkFilm(f: {
  countries: readonly string[];
  year: number | null;
  runtime: number | null;
  genres: readonly string[];
  directors: readonly string[];
}): boolean {
  if (f.countries.length !== 1 || f.countries[0] !== 'JP' || !f.runtime || f.runtime > 90) {
    return false;
  }
  if (f.genres.some((g) => /anim|famil|kids|child|document|music|sci-?fi/i.test(g))) return false;
  const years = f.year !== null && f.year >= 1971 && f.year <= 1988;
  return (
    (years && f.runtime >= 55 && f.runtime <= 80) || f.directors.some((d) => MAKERS.has(maker(d)))
  );
}
