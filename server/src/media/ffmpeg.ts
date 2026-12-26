/**
 * FFmpeg: what is in a video, and pictures out of it. It gets the video as input and gives its
 * answer back to us. It is never told the name of a file to write.
 */
import { execFile } from 'node:child_process';
import { hidden } from './surroundings.js';

interface Limits {
  ms: number;
  bytes: number;
}

function run(program: string, args: string[], { ms, bytes }: Limits): Promise<Buffer> {
  return new Promise((done, failed) => {
    execFile(
      program,
      args,
      { ...hidden(), encoding: 'buffer', timeout: ms, killSignal: 'SIGKILL', maxBuffer: bytes },
      (err, out, said) => {
        if (!err) return done(out);
        const why = err.killed ? 'took too long' : said.toString().trim().slice(0, 300);
        failed(new Error(`${program}: ${why || err.message}`));
      },
    );
  });
}

/**
 * A file, or an address of our own for a video in an archive. Only the way in that belongs to it
 * is open, so a file with a name like "http://…" or "concat:…" is still just a file.
 */
function input(video: string | URL): string[] {
  const file = typeof video === 'string';
  const from = file ? `file:${video}` : video.href;
  return ['-protocol_whitelist', file ? 'file' : 'http,tcp', '-i', from];
}

export interface VideoFacts {
  durationS: number | null;
  bitrate: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  vcodec: string | null;
  /** 'DV', 'HDR10' or 'HLG'. */
  hdr: string | null;
  acodec: string | null;
  channels: number | null;
  /** The languages one can hear, and those one can read. */
  audio: string[];
  subs: string[];
}

interface Stream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  channels?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  color_transfer?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { side_data_type?: string }[];
  tags?: { language?: string };
}

export interface Answer {
  format?: { duration?: string; bit_rate?: string };
  streams?: Stream[];
}

/** "24000/1001" is 23.98. */
function perSecond(rate = ''): number | null {
  const [frames = 0, seconds = 0] = rate.split('/').map(Number);
  return frames && seconds ? Math.round((frames / seconds) * 100) / 100 : null;
}

function hdrOf(picture: Stream): string | null {
  const extras = picture.side_data_list ?? [];
  if (extras.some((e) => /dovi|dolby vision/i.test(e.side_data_type ?? ''))) return 'DV';
  if (picture.color_transfer === 'smpte2084') return 'HDR10';
  return picture.color_transfer === 'arib-std-b67' ? 'HLG' : null;
}

export function factsFrom({ format = {}, streams = [] }: Answer): VideoFacts {
  const of = (type: string) => streams.filter((s) => s.codec_type === type);
  const languages = (list: Stream[]) => [
    ...new Set(list.map((s) => s.tags?.language?.toLowerCase() ?? 'und')),
  ];
  // A cover inside the file counts as video too.
  const picture = of('video').find((s) => !s.disposition?.attached_pic) ?? {};
  const [sound = {}] = of('audio');
  return {
    durationS: format.duration ? Number(format.duration) : null,
    bitrate: format.bit_rate ? Number(format.bit_rate) : null,
    width: picture.width ?? null,
    height: picture.height ?? null,
    fps: perSecond(picture.avg_frame_rate) ?? perSecond(picture.r_frame_rate),
    vcodec: picture.codec_name ?? null,
    hdr: hdrOf(picture),
    acodec: sound.codec_name ?? null,
    channels: sound.channels ?? null,
    audio: languages(of('audio')),
    subs: languages(of('subtitle')),
  };
}

export async function factsOf(video: string | URL): Promise<VideoFacts> {
  const args = ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', ...input(video)];
  const out = await run('ffprobe', args, { ms: 30_000, bytes: 8 << 20 });
  return factsFrom(JSON.parse(out.toString()) as Answer);
}

/** One picture from about that second on, as a JPEG. */
export async function pictureAt(video: string | URL, second: number): Promise<Buffer> {
  // Whole pictures only: the others need those before them, and take far longer.
  const where = ['-skip_frame', 'nokey', '-ss', `${Math.max(0, second)}`];
  const one = ['-an', '-sn', '-dn', '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2"];
  const jpeg = ['-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'];
  const out = await run(
    'ffmpeg',
    ['-v', 'error', '-nostdin', ...where, ...input(video), ...one, ...jpeg],
    { ms: 45_000, bytes: 64 << 20 },
  );
  if (!out.length) throw new Error(`ffmpeg: no picture at ${second}`);
  return out;
}
