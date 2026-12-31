import { describe, expect, it } from 'vitest';
import {
  groupFiles,
  isDrama,
  isExtra,
  labelOf,
  spokenByName,
  type VideoFile,
} from '../src/scan/group.js';
import { looksLikeAdultId, looksLikeGame, parseName } from '../src/scan/parse-name.js';
import { placeEpisode } from '../src/scan/scanner.js';

describe('names', () => {
  it.each([
    ['The.Grand.Budapest.Hotel.2014.1080p.BluRay.x264-GRP.mkv', 'The Grand Budapest Hotel', 2014],
    ['Tigers.Sniff.the.Rose.2026', 'Tigers Sniff the Rose', 2026],
    ['Okusama wa Majo (2004)', 'Okusama wa Majo', 2004],
    ['Alien.Earth.S01E03.1080p.WEB-DL-GRP.mkv', 'Alien Earth', null],
    ['[SubsPlease] Dandadan - 12 (1080p) [ABCD1234].mkv', 'Dandadan', null],
    ['[SubsPlease] Maou 2099 - 01 (1080p) [EDFF4411].mkv', 'Maou 2099', null],
  ])('%s', (name, title, year) => {
    const p = parseName(name, /\.mkv$/.test(name));
    expect(p.title).toBe(title);
    expect(p.year ?? null).toBe(year);
  });

  it('leaves out what is no film or show', () => {
    for (const n of ['SAVR-271', '3dsvr-1955', 'ebvr00116']) expect(looksLikeAdultId(n)).toBe(true);
    for (const n of ['Quartet.2017.S01', 'HORIMIYA.2021.1080p']) {
      expect(looksLikeAdultId(n)).toBe(false);
      expect(looksLikeGame(n)).toBe(false);
    }
    expect(looksLikeGame('Granblue Fantasy Relink-RUNE')).toBe(true);
    expect(isExtra('Movies/Film/Sample/film-sample.mkv')).toBe(true);
    expect(isExtra('Movies/Film/film.mkv')).toBe(false);
  });
});

const file = (rel: string): VideoFile => ({ path: `D:/${rel}`, rel, size: 1, mtime: 1, added: 1 });
const group = (...rels: string[]) => groupFiles(rels.map(file), () => 'auto');

describe('grouping', () => {
  it('puts the episodes and seasons of a show together', () => {
    const [show, ...others] = group(
      'TV/Alien.Earth.S01/Alien.Earth.S01E01.mkv',
      'TV/Alien.Earth.S01/Alien.Earth.S01E02.mkv',
      'TV/Alien.Earth.S02E01.1080p.mkv',
    );
    expect(others).toEqual([]);
    expect(show).toMatchObject({ series: true });
    expect(show?.files.map((f) => [f.season, f.episode])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
  });
  it('keeps films of a folder apart', () => {
    const groups = group('Movies/Anora.2024.1080p.mkv', 'Movies/Civil.War.2024.1080p.mkv');
    expect(groups.map((g) => [g.names[0], g.year, g.series])).toEqual([
      ['Anora', 2024, false],
      ['Civil War', 2024, false],
    ]);
  });
  it('knows a show by its folder when the files have the names of the episodes', () => {
    const dir = 'Downloads/Total.Recall.2070.Complete.Series-zombiRG';
    const files = ['01.Machine.Dreams.Part.1', '02.Machine.Dreams.Part.2', '03.Self.Inflicted'];
    const groups = group(...files.map((n) => `${dir}/${n}-zombiRG.mkv`));
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ series: true, names: ['Total Recall 2070'], year: null });
    expect(groups[0]?.files.map((f) => f.episode)).toEqual([1, 2, 3]);
    // A list of films is numbered too.
    const films = ['01.Dr.No', '02.Goldfinger', '03.Thunderball'];
    expect(group(...films.map((n) => `Films/Bond/${n}.mkv`))).toHaveLength(3);
  });
  it('knows a show by the folder above that of the season', () => {
    const slug = 'comet-q-complete-series-english-language-collection-bluray-rips-mkv';
    const groups = group(
      `Downloads/${slug}/Season 2/2-01 New Skies.mkv`,
      `Downloads/${slug}/Season 3/3-23 The Long Way Home.mkv`,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ series: true, names: ['comet q'], year: null });
    expect(groups[0]?.files.map((f) => [f.season, f.episode])).toEqual([
      [2, 1],
      [3, 23],
    ]);
    // Two copies of each episode, and the folder of the show itself as the library folder.
    const names = ['1-02 The Second Moon', '1-03 A Quiet Orbit'];
    const copies = names.flatMap((n) => [`${n}.mkv`, `${n}.ia.mp4`]);
    for (const dir of [slug, `Downloads/${slug}`]) {
      const [only, ...others] = group(...copies.map((n) => `${dir}/Season 1/${n}`));
      expect(others).toEqual([]);
      expect(only).toMatchObject({ series: true, names: ['comet q'] });
      expect(only?.files.map((f) => f.episode)).toEqual([2, 2, 3, 3]);
    }
    expect(group('TV/Season 1/1-02 Ransom.mkv')[0]?.names).not.toContain('TV');
    const [show] = group('TV/Columbo Complete Collection/Season 1/1-02 Ransom.mkv');
    expect(show?.names).toEqual(['Columbo']);
    // A collection without seasons is still a shelf.
    expect(
      group('Films/Bond Collection/Dr No.mkv', 'Films/Bond Collection/Skyfall.mkv'),
    ).toHaveLength(2);
  });
  it('reads past a checksum in round brackets, and the hyphens of a web address', () => {
    expect(parseName('[Some-Group]_Skygrid_23_Movie3_(1A2B3C4D).mkv')).toMatchObject({
      title: 'Skygrid 23 Movie3',
      altTitles: ['Skygrid 23 Part III'],
      anime: true,
    });
    const slug = 'mira-molndotter-animerad.s01e01.1-first-day-a1b2c.mp4';
    expect(parseName(slug)).toMatchObject({
      ...{ title: 'mira molndotter animerad', season: 1, episode: 1 },
    });
  });
  it('reads films by their title, not their place in a list or their genre', () => {
    const dir =
      'Downloads/The Moss Golem Complete 5 Movie Collection - Sci-Fi 1984 2023 Eng Rus Multi Subs 1080p [H264-mp4]/The Moss Golem Complete 5 Movie Collection 1080p';
    const end = 'Eng Rus Multi Subs 1080p [H264-mp4].mp4';
    const films = group(
      `${dir}/01 The Moss Golem - Sci-Fi 1984 ${end}`,
      `${dir}/02 The Moss Golem Part II - Sci-Fi 1989 ${end}`,
      `${dir}/05 The Moss Golem ReBoot - Sci-Fi 2023 ${end}`,
    );
    expect(films.map((g) => [g.names, g.year, g.series])).toEqual([
      [['The Moss Golem'], 1984, false],
      [['The Moss Golem Part II'], 1989, false],
      [['The Moss Golem ReBoot', 'The Moss Golem'], 2023, false],
    ]);
    // A number that may well be the title's own stays.
    expect(group('Films/12 Angry Men 1957.mkv')[0]?.names).toEqual(['12 Angry Men']);
    const list = group('Films/01 Alien 1979.mkv', 'Films/12 Angry Men 1957.mkv');
    expect(list.map((g) => g.names)).toEqual([['Alien'], ['12 Angry Men', 'Angry Men']]);
  });
  it('reads that it is the film of a show', () => {
    const p = parseName('gokusen_2009_movie_hd[sars].mp4');
    expect(p).toMatchObject({ title: 'gokusen', year: 2009, altTitles: ['gokusen The Movie'] });
  });
  it('knows a drama from anime, though the files have a checksum', () => {
    const name = '[Over-Time] Blue Blazes - 01v2 [222B8A87].mkv';
    expect(group(`done/Japanese Drama Collection/Blue Blazes (2014)/${name}`)[0]?.kind).toBe('tv');
    expect(group(`done/Blue Blazes/${name}`)[0]?.kind).toBe('anime');
    expect(isDrama('done/xxxHOLiC JDrama/xxxHOLiC E01.mkv')).toBe(true);
    expect(isDrama('done/Dramatical Murder/01.mkv')).toBe(false);
  });
  it('puts a special in the folder of its show with that show', () => {
    const dir = 'TV/Densha Otoko (2005)';
    const groups = group(
      ...['01', '02', '03'].map((n) => `${dir}/Densha_Otoko_${n}.avi`),
      `${dir}/Special/Densha_Otoko_AnotherEnding.avi`,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.names).toEqual(['Densha Otoko']);
    expect(groups[0]?.files.at(-1)).toMatchObject({ season: 0, episode: null });
  });
  it('keeps a drama apart from the anime of the same name', () => {
    const of = (dir: string) =>
      group('TV/xxxHOLiC (2005)/xxxHOLiC (2005) - S01E01.mkv', `TV/${dir}/xxxHOLiC E01.mkv`);
    expect(of('xxxHOLiC JDrama')).toHaveLength(2);
    expect(of('xxxHOLiC')).toHaveLength(1);
  });
  it('joins a folder without a year, unless it is another show', () => {
    const [dated, plain] = ['TV/Quartet (2011)/Quartet - 01.mkv', 'TV/Quartet.S01E01.mkv'];
    const of = (minutes: number, titleOf?: (key: string) => number) =>
      groupFiles(
        [
          { ...file(dated), minutes: 24 },
          { ...file(plain), minutes },
        ],
        undefined,
        titleOf,
      );
    expect(of(24)).toHaveLength(1);
    expect(of(45)).toHaveLength(2);
    expect(of(24, (key) => (key.endsWith('2011') ? 1 : 2))).toHaveLength(2);
    expect(of(24, () => 1)).toHaveLength(1);
  });
  it.each([
    [
      '[A&B][RAW][ガラス 2007(Glass Season1)][TV-ep07][BDRIP][1080P][X264_FLAC].mkv',
      'ガラス',
      1,
      7,
    ],
    ['[Group][Glass Harbor][03v2][720P][10bit].mkv', 'Glass Harbor', null, 3],
    ['[Group][Glass Harbor][S02E04][1080P].mkv', 'Glass Harbor', 2, 4],
    ['[Group][Glass Harbor][第05話][1080P].mkv', 'Glass Harbor', null, 5],
  ])('reads what is all in brackets: %s', (name, title, season, episode) => {
    expect(parseName(name)).toMatchObject({ title, season, episode, special: false });
  });
  it('takes no resolution, year or depth in brackets for an episode', () => {
    expect(parseName('[Group][Glass Harbor][2007][720][10bit].mkv').episode).toBeNull();
  });
  it('makes files in brackets copies of the episodes, not specials without a name', () => {
    const groups = group(
      ...['01', '02'].flatMap((n) => [
        `TV/Glass.S01.1080p.BluRay-[A&B]/[A&B][RAW][ガラス 2007(Glass Season1)][TV-ep${n}][1080P].mkv`,
        `TV/Glass (2007-2013)/Glass/Glass_ep${n}.mkv`,
      ]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.names).toEqual(['Glass']);
    expect(groups[0]?.files.map((f) => [f.season ?? 1, f.episode, f.label])).toEqual([
      [1, 1, null],
      [1, 2, null],
      [1, 1, null],
      [1, 2, null],
    ]);
  });
  it('puts episode 0 with the specials when its name says so', () => {
    const files = group('TV/Glass/Glass_ep00_SP.mkv', 'TV/Glass/Glass_ep01.mkv')[0]?.files;
    expect(files?.map((f) => [f.season, f.episode, f.label])).toEqual([
      [0, 0, 'Glass ep00 SP'],
      [null, 1, null],
    ]);
    expect(parseName('Glass - 00.mkv').special).toBe(false);
  });
  it('never leaves a file without a name', () => {
    expect(labelOf({ rel: 'TV/Glass/[Group][1080P].mkv' })).toBe('[Group][1080P]');
    expect(labelOf({ rel: 'TV/Glass/[Group] Glass_Extra [1080P].mkv' })).toBe('Glass Extra');
  });
  it('reads a number behind the year', () => {
    const p = parseName('Koukou_Kyoushi_1993_01.mkv');
    expect(p).toMatchObject({ title: 'Koukou Kyoushi', year: 1993, yearIsTitle: true, episode: 1 });
    expect(parseName('Blade.Runner.2049.2017.mkv').episode).toBeNull();
  });
  it('reads the language from the folders', () => {
    expect(spokenByName('done/[TV-Japan] 2nd House 1-12 RAW/01.avi')).toBe('jpn');
    expect(spokenByName('done/Japanese Drama Collection 0-G/Show/01.avi')).toBe('jpn');
    expect(spokenByName('done/The Japanese Wife/film.avi')).toBeNull();
  });
  it('knows a show by its folder when the files only have numbers', () => {
    const [g] = group(
      'TV/Okusama wa Majo (2004)/Okusama wa Majo - 01.avi',
      'TV/Okusama wa Majo (2004)/Okusama wa Majo - 02.avi',
    );
    expect(g).toMatchObject({ series: true, year: 2004 });
    expect(g?.files).toHaveLength(2);
  });
});

describe('plain numbers in a folder', () => {
  const places = (dir: string, ...names: string[]) =>
    group(...names.map((n) => `TV/${dir}/${n}`)).map((g) => ({
      name: g.names[0],
      places: g.files.map((f) => `${f.season ?? '-'}/${f.episode}`),
    }));
  it('counts on, also with new versions and doubles', () => {
    expect(
      places(
        'Ryoma Den (2010)',
        'Ryoma_Den_01.mp4',
        'Ryoma_Den_02.mp4',
        'Ryoma_Den_03v2.mp4',
        'Ryoma_Den_04.mp4',
        'Ryoma_Den_04_(2).mp4',
      ),
    ).toEqual([{ name: 'Ryoma Den', places: ['-/1', '-/2', '-/3', '-/4', '-/4'] }]);
  });
  it('is not confused by a number in the title', () => {
    expect(
      places('H2 (2005)', 'h2_j_drama_01.mkv', 'h2_j_drama_02.mkv', 'h2_j_drama_03.mkv'),
    ).toEqual([{ name: 'h2 j drama', places: ['-/1', '-/2', '-/3'] }]);
  });
  it('reads a season and an episode', () => {
    expect(
      places(
        'Pandora (2008)',
        'Pandora_1_01.mp4',
        'Pandora_1_02.mp4',
        'Pandora_2_01.mp4',
        'Pandora_2_02.mp4',
      ),
    ).toEqual([{ name: 'Pandora', places: ['1/1', '1/2', '2/1', '2/2'] }]);
  });
  it('reads a number in brackets, and leaves out the week', () => {
    expect(parseName('鳴門秘帖(7)「絶体絶命の船出」.mkv')).toMatchObject({
      title: '鳴門秘帖',
      episode: 7,
    });
    expect(parseName('あさが来た 第14週「新春」#079 720p.mkv')).toMatchObject({
      title: 'あさが来た',
      episode: 79,
    });
  });
  it('sees past checksums', () => {
    const g = group(
      ...['01[5740B853]', '02[17282143]', '03v2[D2932B8B]'].map(
        (n) => `TV/Trick 1/Trick1_${n}.avi`,
      ),
    );
    expect(g).toHaveLength(1);
    expect(g[0]?.files.map((f) => f.episode)).toEqual([1, 2, 3]);
  });
  it('leaves two films with a number alone', () => {
    expect(group('Films/Eternal Movie 1.mkv', 'Films/Eternal Movie 2.mkv')).toHaveLength(2);
  });
  it.each(['SAVR539_A_8k.mp4', 'bebl00012_0_8k.mp4', 'SSNI060 FHD.mp4', 'DANDYHQVR-014-A.mp4'])(
    '%s has an ID that does not belong here',
    (n) => expect(looksLikeAdultId(n)).toBe(true),
  );
});

describe('numbers that go straight on', () => {
  const list = [
    { season: 1, n: 25, first: 1, last: 25 },
    { season: 2, n: 25, first: 1, last: 25 },
  ];
  it.each([
    [1, 12, 1, 12],
    [1, 41, 2, 16],
    [2, 3, 2, 3],
    [0, 40, 0, 40],
    [1, 99, 1, 99],
  ])('S%i E%i is S%i E%i', (s, e, season, episode) => {
    expect(placeEpisode(list, s, e)).toEqual({ season, episode });
  });
  it('follows a list that numbers on by itself', () => {
    const on = [
      { season: 1, n: 12, first: 1, last: 12 },
      { season: 2, n: 12, first: 13, last: 24 },
    ];
    expect(placeEpisode(on, 1, 14)).toEqual({ season: 2, episode: 14 });
  });
});
