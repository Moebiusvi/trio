/**
 * Reads what a release or file name says: "Andor.S02E03.2160p.WEB-DL…" → Andor, season 2,
 * episode 3. Written against scene releases, Japanese and Chinese dramas and anime fansubs.
 */

export interface ParsedName {
  /** Best title; "" when the name holds nothing but a number or tags. */
  title: string;
  /** Other titles in the same name: "赘婿.第1季.My.Heroic.Husband", "Druk a.k.a. Another Round". */
  altTitles: string[];
  year: number | null;
  /** The year stands before the season ("Dark Matter (2015) S01"): it tells two shows apart. */
  yearIsTitle: boolean;
  /** Null: the name doesn't say. */
  season: number | null;
  episode: number | null;
  /** Last episode of a file with several. */
  episodeEnd: number | null;
  special: boolean;
  /** The name says it is a series: a season, an episode, "Complete". */
  series: boolean;
  /** The name follows the habits of anime groups. */
  anime: boolean;
}

const ANIME_GROUP =
  /^\[(asw|subsplease|ember|judas|erai-raws|horriblesubs|mtbb|okay-subs|sxales|commie|gjm|cleo|anime ?time|reinforce|coalgirls|doki|kametsu|vcb-studio|moozzi2|yameii|toonshub|dkb|hi10|df68|lostyears|smc|nep_blanc|baws|cerberus|deadfish|bonkai77|golumpa|ohys-raws|leopard-raws|nc-raws|lilith-raws|sallysubs|chihiro|fff|underwater|nyaa|tenrai-sensei|erai|nekomoe|kawaiika-raws|ani|trix|varyg)[^\]]*\]/i;

/** Where the title has ended for certain. */
const TAG = new RegExp(
  String.raw`(?:^|[\s([{])(?:${[
    String.raw`\d{3,4}x\d{3,4}p?`,
    String.raw`(?:480|540|576|720|1080|1440|2160|4320)[pi]?(?![\w'])`,
    '4k',
    '8k',
    'uhd',
    'blu-?ray',
    'bd-?(?:rip|remux|dvdrip)?',
    'br-?rip',
    'hd-?(?:rip|tv(?:rip)?)',
    'sdtv',
    'pdtv',
    'dsr',
    'web(?:-?dl|-?rip)?',
    String.raw`dvd(?:-?rip|\d)?`,
    'ntsc',
    'pal',
    'remux',
    'proper',
    'repack',
    'uncut',
    'extended',
    'unrated',
    'remastered',
    "director'?s cut",
    'open matte',
    'upscaled?',
    'multi',
    'dual(?:-audio)?',
    String.raw`[xh]\.? ?26[45]`,
    'hevc',
    'avc',
    'av1',
    'xvid',
    'divx\\d?',
    'aac(?:\\d.*)?',
    'ac3',
    'e?ac-?3',
    'flac',
    'dts',
    'dd[p+]?\\d',
    'hdr(?:10)?',
    '10 ?bits?',
    'raw',
    'complete',
    'batch',
    'finale',
    'uncensored',
    'subbed',
    'eng(?:lish)? sub(?:s|bed|titles)?',
    'english subtitles',
    'uhq',
  ].join('|')})(?=$|[\s)\]},._-])`,
  'i',
);

const NETWORK =
  /\s(?:amzn|amazon|nf|netflix|hulu|viki|dsnp|disney\+|max|atvp|u-?next|unxt|unext|abema(?:-tv)?|fod|tver|wowow|kktv|dmm-?tv|nhkp|nhk|gbr|umbrella|jpn?|nordic|kowb|itunes|crunchyroll|cr|hbo)\s*$/i;

/** "The Moss Golem - Sci-Fi 1984": what sort of film it is, behind its title. */
const GENRE =
  /(?<=\S)\s[-–]\s(?:(?:sci-?fi|science fiction|horror|comedy|action|adventure|thriller|drama|fantasy|romance|crime|mystery|western|animation|documentary|family|war)(?:[\s,&/-]+|$))+$/i;

const norm0 = (s: string) => s.normalize('NFKC').replace(/[’`´]/g, "'");

/** For comparing titles: no case, accents, punctuation or articles. Keeps Japanese and Chinese. */
export function normTitle(s: string): string {
  return norm0(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?<=[a-z])\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/&/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/^(?:the|a|an) (?=.)/, '')
    .trim();
}

function tidy(s: string): string {
  let out = s
    .replace(/[([{【][\s\-–]*$/, '')
    .replace(/^[\s\-–_.,~:)\]]+|[\s\-–_,~:([]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  for (let before = ''; before !== out; ) {
    before = out;
    out = out.replace(NETWORK, '').trim();
  }
  return out;
}

const HAN: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};
const count = (s: string) => HAN[s] ?? Number(s);

type Found = { at: number; end: number; season?: number; ep?: number; epEnd?: number };

const PATTERNS: [RegExp, (m: RegExpExecArray) => Omit<Found, 'at' | 'end'>][] = [
  [
    /\bS(\d{1,2})(?:P\d{1,2})?[\s._-]*EP?(\d{1,4})(?:v\d)?(?:[\s-]*-?EP?(\d{1,4}))?(?!\d)/i,
    (m) => ({ season: Number(m[1]), ep: Number(m[2]), ...(m[3] ? { epEnd: +m[3] } : {}) }),
  ],
  [
    /\b(\d{1,2})x(\d{2,3})(?:-(?:\d{1,2}x)?(\d{2,3}))?(?![\dx])/i,
    (m) => ({ season: Number(m[1]), ep: Number(m[2]), ...(m[3] ? { epEnd: +m[3] } : {}) }),
  ],
  [/第\s*(\d{1,2}|[一二三四五六七八九十])\s*[季期]/, (m) => ({ season: count(m[1] ?? '') })],
  [/第\s*(\d{1,4})\s*[話话集回]/, (m) => ({ ep: Number(m[1]) })],
  // "鳴門秘帖(7)「絶体絶命の船出」"
  [/\((\d{1,3})\)(?=\s*「)/, (m) => ({ ep: Number(m[1]) })],
  [
    /(?<![\p{L}\p{N}])(?:EP?|Episode\s*|#)\s?(\d{1,4})(?:v\d)?(?:\s?[-~]\s?(?:EP?)?(\d{1,4}))?(?![\p{L}\p{N}])/iu,
    (m) => ({ ep: Number(m[1]), ...(m[2] ? { epEnd: +m[2] } : {}) }),
  ],
  [
    /\bS(\d{1,2})(?:P\d{1,2})?(?:\s?[-+~]\s?(?:S?\d{1,2}|SP))?\b/i,
    (m) => ({ season: Number(m[1]) }),
  ],
  [/\bSeason\s?(\d{1,2})\b/i, (m) => ({ season: Number(m[1]) })],
  [/\b(\d)(?:st|nd|rd|th) Season\b/i, (m) => ({ season: Number(m[1]) })],
  // "Koukou_Kyoushi_1993_01"
  [/(?<=\S\s\(?(?:19|20)\d{2}\)?)\s(\d{2})(?:v\d)?(?=\s*(?:$|\[))/, (m) => ({ ep: Number(m[1]) })],
  // "Title - 07", "Title - 07v2 [1080p]"
  [
    /\s[-–]\s(\d{1,4})(?:v\d)?(?:\s?[-~]\s?(\d{1,4}))?(?=\s*(?:$|[[(]|END\b|\s-\s))/i,
    (m) => ({ ep: Number(m[1]), ...(m[2] ? { epEnd: +m[2] } : {}) }),
  ],
];

const SPECIAL = /(?:^|[\s([])(?:SPs?|Specials?|OVA|OAD|ONA|Omake)\s?\d{0,2}(?=$|[\s)\].])/i;

/** All of it is in square brackets: "[Group][Show][01][1080P]". */
export const inBrackets = (name: string): boolean =>
  /^\s*(?:\[[^\]]*\]\s*){2,}(?:\.[a-z][a-z0-9]{1,4})?$/i.test(name);

/** "01", "TV-ep01", "第01話", "S01E01", but not "720" or "10bit". */
const BRACKET_EPISODE =
  /^(?:TV[\s._-]*)?(?:(S\d{1,2})[\s._-]*EP?|EP?|Episode\s*|#|第)?\s*(?!(?:480|540|576|720)$)(\d{1,3})(?:v\d)?\s*(?:[話话集回]|END)?$/i;

/** "[Group][Show][TV-ep01][1080P]" → "Show EP01 1080P". Null when no part is just an episode. */
function openBrackets(s: string): string | null {
  if (!inBrackets(s)) return null;
  const parts = [...s.matchAll(/\[([^\]]*)\]/g)].map((m) => (m[1] ?? '').trim());
  const at = parts.findIndex((p) => BRACKET_EPISODE.test(p));
  const episode = BRACKET_EPISODE.exec(parts[at] ?? '');
  if (!episode) return null;
  // The group is in front; the title is the last thing before the episode that isn't a tag.
  const title = parts.slice(0, at).findLast((p) => p && TAG.exec(p)?.index !== 0);
  return [title, `${episode[1] ?? ''}EP${episode[2]}`, ...parts.slice(at + 1)]
    .filter((p) => p)
    .join(' ');
}

export function parseName(input: string, isFile = true): ParsedName {
  let s = norm0(input);
  if (isFile) s = s.replace(/\.[a-z][a-z0-9]{1,4}$/i, '');
  // "Skygrid_23_Movie3_(1A2B3C4D)": the same in round brackets. "(20240101)" is a date.
  s = s.replace(/\((?!\d{8}\))([0-9A-F]{8})\)/g, '[$1]');
  const anime = ANIME_GROUP.test(s) || /\[[0-9A-F]{8}\]\s*$/.test(s);
  // "Densha_Otoko_01[5740B853]": a checksum.
  s = s.replace(/\[[0-9A-F]{8}\]/gi, ' ').trim();
  // Groups and sites in front: "[ASW] Title", "【推しの子】" is part of a title.
  s = (isFile && openBrackets(s)) || s.replace(/^(?:\s*\[[^\]]*\])+\s*(?=\S)/, '');
  // Dots and underscores are spaces, but not in "5.1", "Mr. Bride" or "...".
  s = s.replace(/_/g, ' ');
  if (!/\s/.test(s.trim()) || (s.match(/\./g)?.length ?? 0) > 3) {
    s = s.replace(/\.(?=\D|\d{2,}|\d(?:\.|\s|$)|$)|(?<=\D)\.(?=\d)/g, ' ');
  }
  // "comet-q-complete-series-bluray-rips": the hyphens of a web address, but not those of "1-12".
  if (/^[a-z\d]+(?:-[a-z\d]+){3,}$/i.test(s)) s = s.replace(/(?<!\d)-|-(?!\d)/g, ' ');
  // "(2008) Detroit Metal City": the year goes behind the title.
  s = s.replace(/\s{2,}/g, ' ').replace(/^\s*\(((?:19|20)\d{2})\)\s*([^[(]+)/, '$2 ($1) ');

  const found: Found[] = [];
  for (const [re, read] of PATTERNS) {
    const m = re.exec(s);
    if (!m) continue;
    const value = read(m);
    // A year is no episode, and neither is a resolution.
    if (value.ep !== undefined && value.ep >= 1900 && value.ep <= 2099) continue;
    found.push({ ...value, at: m.index, end: m.index + m[0].length });
  }
  const withEp = found.find((f) => f.ep !== undefined);
  const withSeason = found.find((f) => f.season !== undefined);
  const tagAt = TAG.exec(s)?.index ?? s.length;
  const special = SPECIAL.exec(s);

  // The last year before the quality tags: "Blade Runner 2049 2017 1080p".
  let year: { at: number; value: number } | null = null;
  for (const m of s.matchAll(/(?<![\d\p{L}-])((?:19|20)\d{2})(?![\d\p{L}]|-\d)/gu)) {
    if (m.index > 0 && (m.index < tagAt || !year) && s.slice(0, m.index).trim().length > 0) {
      const value = Number(m[1]);
      if (value <= new Date().getFullYear() + 2) year = { at: m.index, value };
    }
  }

  const marks = [
    ...found.map((f) => f.at),
    tagAt,
    ...(year ? [year.at] : []),
    ...(special && special.index > 0 ? [special.index] : []),
  ].filter((n) => n >= 0);
  // "2nd House 1-12 RAW": a range of episodes in a folder's name.
  const range = /\s\(?(?:ep)?\d{1,2}\s?[-~]\s?(?:ep)?\d{2}\b/i.exec(s);
  if (range && !withEp) marks.push(range.index);
  // "あさが来た 第14週「新春、恋心のゆくえ」#079": the week is no part of the title.
  const week = /第\s*\d{1,3}\s*週/.exec(s);
  if (week && week.index > 0) marks.push(week.index);
  const cut = Math.min(s.length, ...marks);
  let title = tidy(s.slice(0, cut)).replace(GENRE, '');
  // "mira-molndotter-animerad.s01e01": words of a web address.
  if (/^[a-z\d]+(?:-[a-z\d]+){2,}$/.test(title)) title = title.replace(/-/g, ' ');

  const alts: string[] = [];
  // "The Moss Golem ReBoot": people add that to tell it from the first one.
  const again = /^(.+?)[\s-]+(?:reboot|remake)$/i.exec(title);
  if (again && year) alts.push(tidy(again[1] ?? ''));
  const seasonEnd = withSeason?.end;
  if (seasonEnd !== undefined && /[\u3040-\u9fff]/.test(s.slice(0, cut))) {
    const rest = s.slice(seasonEnd);
    const next = Math.min(
      rest.length,
      ...[/\bS\d{1,2}/i, /\b(?:19|20)\d{2}\b/, TAG].map(
        (re) => re.exec(rest)?.index ?? rest.length,
      ),
    );
    const other = tidy(rest.slice(0, next));
    if (/[a-z]{2}/i.test(other)) alts.push(other);
  }
  const aka = /^(.+?)\s(?:a\.?k\.?a\.?)\s(.+)$/i.exec(title);
  if (aka) {
    title = tidy(aka[1] ?? '');
    alts.push(tidy(aka[2] ?? ''));
  }
  // "Skygrid 23 Movie3": "Skygrid 23 Part III" elsewhere.
  const part = /^(.+?)\sMovie\s?([1-5])(?=$|\s)/i.exec(title);
  if (part?.[1]) {
    const n = ['', 'II', 'III', 'IV', 'V'][Number(part[2]) - 1];
    alts.push(n ? `${part[1]} Part ${n}` : part[1]);
  }
  // "Attack on Titan (Shingeki no Kyojin)"
  const paren = /^(.+?)\s*\(([^()]*\p{L}{3}[^()]*)\)$/u.exec(title);
  if (paren) {
    title = tidy(paren[1] ?? '');
    alts.push(tidy(paren[2] ?? ''));
  }
  // "天間荘の三姉妹 Sky High"
  const mixed = /^([^a-z]*[\u3040-\u9fff][^a-z]*?)\s+([a-z][a-z\s'!?&:-]{5,})$/i.exec(title);
  if (mixed) alts.push(tidy(mixed[1] ?? ''), tidy(mixed[2] ?? ''));

  // "gokusen_2009_movie": the film of the show, which has a longer name.
  if (year && title && !/\bmovie\b/i.test(title) && /^[\s)\]-]*movie\b/i.test(s.slice(year.at + 4)))
    alts.push(`${title} The Movie`);

  // Only a number is left, like "01.mkv" or "12 [1080p]": an episode of its folder.
  let ep = withEp;
  if (!ep && isFile && /^\d{1,3}$/.test(title)) {
    ep = { at: 0, end: title.length, ep: Number(title) };
    title = '';
  }

  const season = withSeason?.season ?? ep?.season ?? null;
  const firstMark = Math.min(...found.map((f) => f.at), s.length);
  // "Show_ep00_SP" is one as well: a story from before the first episode.
  const isSpecial = !!special && (!ep?.ep || season === 0 || /\b(?:SP|OVA|OAD)\s?\d/i.test(s));
  return {
    title,
    altTitles: alts.filter((a) => a && a !== title),
    year: year?.value ?? null,
    yearIsTitle: !!year && year.at < firstMark,
    season,
    episode: ep?.ep ?? null,
    episodeEnd: ep?.epEnd && ep.epEnd > (ep.ep ?? 0) && ep.epEnd < 1900 ? ep.epEnd : null,
    special: isSpecial || season === 0,
    series:
      season !== null ||
      ep !== undefined ||
      !!range ||
      /\b(?:complete|batch)\b/i.test(s) ||
      /\bdrama\b/i.test(s.slice(cut)),
    anime,
  };
}

/** "SAVR-271", "3DSVR-1088 - Name", "2024-03-16 SAVR-335", "savr1081": not for this library. */
export function looksLikeAdultId(name: string): boolean {
  const s = norm0(name).replace(/\.(?:[a-z][a-z0-9]{1,3})$/i, '');
  const m = /(?:^|[\s([@_])(\d?[a-z]{2,10}(?:\d[a-z])?)-(\d{3,5})(?=$|[\s)\][._-]|[a-z]\b)/i.exec(
    s,
  );
  if (
    m &&
    (/vr$/i.test(m[1] ?? '') || !/^(?:19|20)\d{2}$/.test(m[2] ?? '')) &&
    !/^(?:ep|vol|part|disc|cd|dvd|season)$/i.test(m[1] ?? '')
  ) {
    return true;
  }
  const bare = s.replace(/(?:[\s._-]*(?:4k|8k|vr|fhd|uncensored))+$/i, '');
  return (
    /^\d?[a-z]{3,6}\s?0*\d{3,5}$/i.test(bare) ||
    // "SAVR539_A", "bebl00012_0"
    /^\d?[a-z]{3,6}\d{3,5}[\s_-][a-z\d]$/i.test(bare) ||
    (/\bxxx\b/i.test(s) && /\bvr\s?180\b/i.test(s)) ||
    /^\d{6}[_-]\d{2,3}(?:-|$)/.test(s) ||
    /\b(?:sis001|heyzo|caribbeancom|1pondo|fc2)\b/i.test(s)
  );
}

/** Software, not video: its folders are never opened. */
export const looksLikeGame = (name: string): boolean =>
  /-(?:rune|codex|tenoke|plaza|skidrow|flt|reloaded|empress|p2p|dodi|elamigos)$/i.test(
    name.trim(),
  ) || /\[(?:dodi|fitgirl)[^\]]*\]|\bupdate\.v\d/i.test(name);
