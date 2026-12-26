/** A made-up library with real names: short clips in place of films. For tests and for development. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const range = (n: number, name: (n: string) => string, from = 1) =>
  Array.from({ length: n }, (_, i) => name(String(i + from).padStart(2, '0')));

export const NAMES: string[] = [
  'Movies/The.Grand.Budapest.Hotel.2014.1080p.BluRay.x264-GRP/the.grand.budapest.hotel.mkv',
  'Movies/Anora.2024.2160p.WEB-DL.DDP5.1.Atmos.HDR.H.265-GRP.mkv',
  'Movies/Civil.War.2024.1080p.WEB-DL.H.264-GRP.mkv',
  'Movies/Gladiator.II.2024.2160p.UHD.BluRay.x265-GRP.mkv',
  'Movies/The Thin Man (1934)/The Thin Man (1934).mkv',
  'Movies/The Passion of Joan of Arc 1928 1080p.mkv',
  'Movies/Brotherhood.of.the.Wolf.2001.1080p.BluRay.mkv',
  'Movies/Bullet.Train.Explosion.2025.1080p.NF.WEB-DL-GRP.mkv',
  'Movies/Waiting in the Dark (2006).mkv',
  'Movies/Your.Eyes.Tell.2020.1080p.WEB-DL.mkv',
  'Movies/The Confidence Man JP Princess 2020 1080p.mkv',
  'Movies/Tampopo.1985.1080p.BluRay.mkv',
  ...range(
    8,
    (n) => `TV/Alien.Earth.S01.1080p.WEB-DL-GRP/Alien.Earth.S01E${n}.1080p.WEB-DL-GRP.mkv`,
  ),
  ...range(6, (n) => `TV/Dune.Prophecy.S01E${n}.2160p.WEB-DL.HDR-GRP.mkv`),
  ...range(
    8,
    (n) => `TV/Tigers.Sniff.the.Rose.2026.S01.1080p.WEB-DL/Tigers.Sniff.the.Rose.S01E${n}.mkv`,
  ),
  ...range(11, (n) => `TV/Okusama wa Majo (2004)/Okusama wa Majo - ${n}.avi`),
  ...range(10, (n) => `TV/Quartet.2017.S01.1080p/Quartet.2017.S01E${n}.1080p.mkv`),
  ...range(11, (n) => `TV/1.Litre.of.Tears.S01/1.Litre.of.Tears.S01E${n}.mkv`),
  ...range(12, (n) => `TV/Great Teacher Onizuka 1998/Great Teacher Onizuka 1998 ep${n}.mkv`),
  ...range(8, (n) => `TV/Hirayasumi.S01/Hirayasumi.S01E${n}.1080p.mkv`),
  ...range(9, (n) => `TV/The.Makanai.Cooking.for.the.Maiko.House.S01/The.Makanai.S01E${n}.mkv`),
  ...range(8, (n) => `TV/我的阿勒泰.To.the.Wonder.S01.2024.2160p/To.the.Wonder.S01E${n}.mkv`),
  ...range(10, (n) => `TV/Beach.Boys.1997.S01/Beach.Boys.S01E${n}.mkv`),
  ...range(9, (n) => `TV/Galileo.S01/Galileo.S01E${n}.mkv`),
  ...range(12, (n) => `Anime/[SubsPlease] Dandadan - ${n} (1080p) [ABCD1234].mkv`),
  ...range(3, (n) => `Anime/Dandadan.S02.1080p/Dandadan.S02E${n}.1080p.mkv`),
  ...range(
    24,
    (n) => `Anime/Kusuriya no Hitorigoto/[SubsPlease] Kusuriya no Hitorigoto - ${n} (1080p).mkv`,
  ),
  ...range(12, (n) => `Anime/[SubsPlease] Zenshuu - ${n} (1080p).mkv`),
  ...range(20, (n) => `Anime/[SubsPlease] Shangri-La Frontier - ${n} (1080p).mkv`),
  ...range(13, (n) => `Anime/Tonari no Kaibutsu-kun v2/Tonari no Kaibutsu-kun - ${n}.mkv`),
  ...range(12, (n) => `Anime/[SubsPlease] Raise wa Tanin ga Ii - ${n} (1080p).mkv`),
  ...range(13, (n) => `Anime/HORIMIYA.2021.1080p.BluRay/HORIMIYA - ${n}.mkv`),
  ...range(26, (n) => `Anime/Cowboy Bebop/Cowboy.Bebop.E${n}.1080p.BluRay.mkv`),
  'Anime/Movies/Your.Name.2016.1080p.BluRay.mkv',
  'Anime/Movies/Perfect.Blue.1997.1080p.BluRay.mkv',
  'Anime/Movies/Spirited.Away.2001.2160p.mkv',
  'Anime/Movies/Violence Voyager (2018).mkv',
  'Anime/Movies/Akira.1988.2160p.UHD.mkv',
];

/** Short, small clips that look like something. */
function clips(dir: string, seconds: number): string[] {
  mkdirSync(dir, { recursive: true });
  const colors = [
    ['0x1b2a49', '0xd9694a'],
    ['0x0f3d3e', '0xe2c275'],
    ['0x2b1b3d', '0xc94f7c'],
    ['0x26323a', '0x8fb8c9'],
  ];
  return colors.map(([a, b], i) => {
    const file = path.join(dir, `clip${i}-${seconds}.mp4`);
    if (!existsSync(file)) {
      execFileSync(
        'ffmpeg',
        [
          ...['-v', 'error', '-y', '-f', 'lavfi'],
          ...[
            '-i',
            `gradients=s=1280x720:c0=${a}:c1=${b}:x0=0:y0=0:x1=1280:y1=720:speed=0.01:r=12`,
          ],
          ...['-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', String(seconds)],
          ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '12'],
          ...['-c:a', 'aac', '-b:a', '16k', '-movflags', '+faststart', file],
        ],
        { windowsHide: true },
      );
    }
    return file;
  });
}

export function demoLibrary(dir: string, names = NAMES, seconds = 90): void {
  const made = clips(path.join(dir, '..', 'clips'), seconds);
  names.forEach((name, i) => {
    const file = path.join(dir, name);
    if (existsSync(file)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    copyFileSync(made[i % made.length] ?? '', file);
    // Added over the last weeks.
    const when = new Date(Date.now() - i * 5 * 3600_000);
    utimesSync(file, when, when);
    if (i % 7 === 0) {
      const text = '1\n00:00:01,000 --> 00:00:30,000\n<i>Good evening.</i>\n\n';
      writeFileSync(file.replace(/\.\w+$/, '.en.srt'), text);
    }
  });
}
