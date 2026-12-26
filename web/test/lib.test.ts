import { describe, expect, it } from 'vitest';
import { ranges } from '../src/components/Episodes';
import { bytes, clock, length, quality, timeLeft, years } from '../src/lib/format';
import { browse, options, readFilters, search, similar, writeFilters } from '../src/lib/library';
import { card, state } from './server';

const filters = (q = '') => readFilters(new URLSearchParams(q));

describe('browsing', () => {
  it('filters and sorts', () => {
    const cards = [
      card(1, 'The Zebra', { genres: ['Crime'], year: 1994 }),
      card(2, 'A Bee', { genres: ['Crime', 'Drama'], year: 1999, watched: 1 }),
      card(3, 'Cat', { progress: 0.4, width: 3840 }),
      card(4, 'Dog', { kind: 'tv' }),
    ];
    const names = (q: string) => browse(cards, 'movie', filters(q)).map((c) => c.title);
    expect(names('')).toEqual(['Cat', 'A Bee', 'The Zebra']);
    expect(names('sort=title')).toEqual(['A Bee', 'Cat', 'The Zebra']);
    expect(names('genre=Crime&show=unwatched')).toEqual(['The Zebra']);
    expect(names('show=started')).toEqual(['Cat']);
    expect(names('show=watched')).toEqual(['A Bee']);
    expect(names('decade=1990')).toEqual(['A Bee', 'The Zebra']);
    expect(names('4k')).toEqual(['Cat']);
    expect(options(cards, 'movie', filters('decade=1990'), 'genre')).toEqual([
      { value: 'Crime', n: 2 },
      { value: 'Drama', n: 1 },
    ]);
  });
  it('ignores nonsense in the address, and leaves out what is usual', () => {
    expect(filters('sort=constructor&show=x')).toMatchObject({ sort: 'added', show: '' });
    expect(writeFilters(filters('sort=added&genre=War')).toString()).toBe('genre=War');
  });
});

describe('searching', () => {
  const found = (q: string) => search(state.cards, q).map((f) => [f.card.title, f.person]);
  it.each([
    ['thin man', 'The Thin Man'],
    ['タンポポ', 'Tampopo'],
    ['quart', 'Quartet'],
    ['nobodyknows', 'Nobody Knows'],
  ])('%s', (q, title) => expect(found(q)).toEqual([[title, null]]));
  it('finds people, and nothing for nothing', () => {
    expect(found('watanabe')).toEqual([['Tampopo', 'Ken Watanabe']]);
    expect(found('  ')).toEqual([]);
  });
});

it('suggests what is alike', () => {
  const a = card(1, 'A', { genres: ['Crime', 'Drama'] });
  const cards = [
    a,
    card(2, 'B', { genres: ['Crime', 'Drama'] }),
    card(3, 'C', { genres: ['War'] }),
  ];
  expect(similar(cards, a).map((c) => c.title)).toEqual(['B']);
});

it('writes numbers the way people do', () => {
  expect([clock(5025), clock(65)]).toEqual(['1:23:45', '1:05']);
  expect([length(101), length(60), length(45)]).toEqual(['1 h 41 min', '1 h', '45 min']);
  expect([timeLeft(3000, 6000), timeLeft(0, 6000)]).toEqual(['50 min left', null]);
  expect([bytes(4.2e9), bytes(7e8)]).toEqual(['4.2 GB', '700 MB']);
  expect([quality(3840), quality(1920), quality(null)]).toEqual(['4K', '1080p', null]);
  expect(years({ year: 1998, endYear: 2001, series: true })).toBe('1998–2001');
  expect(ranges([9, 3, 4, 5])).toBe('3–5, 9');
});
