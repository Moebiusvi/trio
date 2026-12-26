/** Videos on their way to a phone, and the PC that has to stay awake for them. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withPlayer } from '../src/media/programs.js';
import { StayAwake } from '../src/media/stay-awake.js';
import { Http } from '../src/meta/http.js';
import { askedFor, awakeWhileSending } from '../src/server/send-video.js';
import { linesOf, webVtt } from '../src/server/subtitles.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('stays awake until the last one is done, and a little longer', () => {
  const end = vi.fn();
  const ask = vi.fn(() => end);
  const awake = new StayAwake(ask, 1000);
  const [one, two] = [awake.hold(), awake.hold()];
  one();
  one();
  vi.advanceTimersByTime(5000);
  expect(end).not.toHaveBeenCalled();
  two();
  vi.advanceTimersByTime(900);
  const three = awake.hold();
  vi.advanceTimersByTime(5000);
  expect(end).not.toHaveBeenCalled();
  three();
  vi.advanceTimersByTime(1000);
  expect([ask.mock.calls.length, end.mock.calls.length]).toEqual([1, 1]);
});

it('doesn’t stay awake for a paused video', () => {
  let held = 0;
  let close = () => {};
  const awake = {
    hold: () => {
      held++;
      return () => void held--;
    },
  };
  const video = { bytesRead: 0, once: (_: 'close', then: () => void) => (close = then) };
  awakeWhileSending(video, awake, 100);
  vi.advanceTimersByTime(499);
  expect(held).toBe(1);
  vi.advanceTimersByTime(1000);
  expect(held).toBe(0);
  video.bytesRead = 5;
  vi.advanceTimersByTime(100);
  expect(held).toBe(1);
  close();
  expect(held).toBe(0);
});

it.each([
  [undefined, null],
  ['bytes=0-', [0, 9]],
  ['bytes=2-4', [2, 4]],
  ['bytes=5-99', [5, 9]],
  ['bytes=-3', [7, 9]],
  ['bytes=4-2', null],
  ['bytes=1-2,4-5', null],
])('reads the part asked for in %s', (header, part) => {
  expect(askedFor(header, 10)).toEqual(part);
});

it('makes subtitles a browser can show', () => {
  const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>You & me</i>\r\n\r\n';
  const ass = 'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\an8}Well, yes\\Nno';
  expect(webVtt(linesOf(Buffer.from(srt + ass)))).toBe(
    'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nYou &amp; me\n\n00:00:03.000 --> 00:00:04.000\nWell, yes\nno\n',
  );
});

it('starts a player at the right place', () => {
  const player = { path: 'C:\\p.exe', args: ['{file}'], startArgs: ['{file}', '/start', '{ms}'] };
  const file = 'E:\\$& {s}.mkv';
  expect(withPlayer(player, file).args).toEqual([file]);
  expect(withPlayer(player, file, 1.5)).toMatchObject({
    args: [file, '/start', '1500'],
    seeks: true,
  });
  expect(withPlayer({ ...player, path: null }, 'E:\\a, b.mkv', 9)).toMatchObject({
    args: ['"E:\\a, b.mkv"'],
    seeks: false,
  });
});

it('asks a source again after a hiccup, but not for ever', async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const answers = [new Response('', { status: 500 }), Response.json({ ok: 1 })];
  const later = new Http('Source', 0, async () => answers.shift() as Response, sleep);
  expect(await later.json('https://source.test')).toEqual({ ok: 1 });
  expect(waits).toEqual([1000]);
  const never = vi.fn(async () => new Response('', { status: 500 }));
  await expect(new Http('Source', 0, never, sleep).text('https://source.test')).rejects.toThrow(
    'Source can’t be reached (HTTP 500).',
  );
  expect(never).toHaveBeenCalledTimes(4);
  expect(waits).toEqual([1000, 1000, 2000, 4000]);
});
