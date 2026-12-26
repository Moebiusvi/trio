/** Plays in the page itself: on phones and tablets, and where no player can be started. */
import { ArrowLeft } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../api/client';
import type { Watch } from '../api/types';
import { LoadError } from '../components/Parts';
import { codec } from '../lib/format';
import { refresh, useWorld } from '../lib/hooks';
import { isRemote, usePrefs, useSession } from '../lib/store';

/** How another app gets the video. The link is signed, and works for some hours. */
function links(w: Watch): { app: string; href: string; url: string }[] {
  const url = new URL(w.link ?? w.url, window.location.href).href;
  const agent = navigator.userAgent;
  if (/android/i.test(agent)) {
    const intent = (app: string) =>
      `intent:${url}#Intent;type=video/*;${app ? `package=${app};` : ''}end`;
    return [
      { app: 'VLC', href: intent('org.videolan.vlc'), url },
      { app: 'another app', href: intent(''), url },
    ];
  }
  if (/iphone|ipad/i.test(agent) || (/mac/i.test(agent) && navigator.maxTouchPoints > 1)) {
    return [
      {
        app: 'VLC',
        href: `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(url)}`,
        url,
      },
      { app: 'Infuse', href: `infuse://x-callback-url/play?url=${encodeURIComponent(url)}`, url },
    ];
  }
  return [];
}

function CantPlay({ w, problem, retry }: { w: Watch; problem: string | null; retry: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const apps = links(w);
  const url = new URL(w.link ?? w.url, window.location.href).href;
  return (
    <div
      role="alert"
      data-testid="cant-play"
      className="absolute inset-0 grid place-items-center overflow-y-auto bg-bg p-6"
    >
      <div className="grid max-w-[46ch] justify-items-start gap-4">
        <h2 className="title-row m-0">{problem ?? 'This browser can’t play this video'}</h2>
        {!problem && (
          <p className="m-0 text-soft">
            It is{' '}
            {[w.container.toUpperCase(), codec(w.vcodec), codec(w.acodec)]
              .filter(Boolean)
              .join(', ')}
            , which browsers often don’t know. A player app like VLC does, and the video isn’t
            changed on its way. Your place isn’t kept there.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!problem &&
            apps.map((a, i) => (
              <a key={a.app} className={i ? 'btn' : 'btn-solid'} href={a.href}>
                Open in {a.app}
              </a>
            ))}
          <button type="button" className="btn" onClick={retry}>
            Try again
          </button>
        </div>
        {!problem && w.link && (
          <details className="w-full text-sm text-soft">
            <summary className="min-h-11 cursor-pointer content-center">Open it by hand</summary>
            <p className="mt-0">
              Paste this address in your player app under “Network stream”. It works for some hours.
              Don’t share it.
            </p>
            <div className="flex gap-2">
              <input
                ref={input}
                readOnly
                aria-label="Address of this video"
                className="field"
                value={url}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                className="btn"
                onClick={() => {
                  // navigator.clipboard only exists on https pages, which this isn't.
                  input.current?.select();
                  setCopied(document.execCommand('copy'));
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function Stage({ w }: { w: Watch }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const named = usePrefs((p) => p.spoilers) !== 'names';
  const video = useRef<HTMLVideoElement>(null);
  const [start] = useState(() =>
    params.has('start') ? Number(params.get('start')) || 0 : w.position,
  );
  const [problem, setProblem] = useState<{ text: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [bar, setBar] = useState(true);
  const [nextIn, setNextIn] = useState<number | null>(null);
  const sent = useRef(0);
  // Apart from the element, which is gone already when the page is left.
  const place = useRef({ at: 0, of: w.duration ?? 0 });

  const save = useEffectEvent(() => {
    const { at, of } = place.current;
    if (at < 20 || Math.abs(at - sent.current) < 1) return;
    sent.current = at;
    void api.progress(w.file, at, of).catch(() => undefined);
  });
  useEffect(() => {
    const timer = setInterval(() => save(), 10_000);
    const hide = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hide);
      save();
    };
  }, []);

  // The bar at the top goes away with the browser's own controls.
  const [touched, setTouched] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every touch starts the wait again
  useEffect(() => {
    if (!bar) return;
    const timer = setTimeout(() => {
      if (video.current && !video.current.paused) setBar(false);
    }, 3000);
    return () => clearTimeout(timer);
  }, [bar, touched]);
  const wake = () => {
    setBar(true);
    setTouched((n) => n + 1);
  };

  const goNext = useEffectEvent(() => {
    if (w.next) navigate(`/watch/${w.next.file}`, { replace: true });
  });
  useEffect(() => {
    if (nextIn === null) return;
    const timer = setTimeout(() => (nextIn <= 1 ? goNext() : setNextIn(nextIn - 1)), 1000);
    return () => clearTimeout(timer);
  }, [nextIn]);

  /** The browser only says "no source": ask whether that is the video, or something else. */
  const failed = async () => {
    const res = await fetch(w.url, { headers: { Range: 'bytes=0-0' } }).catch(() => null);
    if (res?.status === 401) return useSession.setState({ signedIn: false, ended: true });
    setProblem({
      text: !res
        ? isRemote()
          ? 'Can’t reach the PC. Is it on?'
          : 'Trio isn’t running'
        : res.ok
          ? null
          : 'This video isn’t there right now. Is its drive turned on?',
    });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only shows the bar with the Back link
    <div
      className="fixed inset-0 bg-black"
      onPointerMove={wake}
      onPointerDown={wake}
      onFocus={wake}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: there are captions when the library has them */}
      <video
        key={attempt}
        ref={video}
        data-testid="video"
        src={w.url}
        controls
        autoPlay
        playsInline
        width={1920}
        height={1080}
        className="size-full object-contain"
        aria-label={[w.title.title, w.label].filter(Boolean).join(', ')}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (start > 0 && start < v.duration - 5) v.currentTime = start;
        }}
        onTimeUpdate={(e) => {
          // Sound without a picture: it knows the one, not the other.
          const v = e.currentTarget;
          place.current = {
            at: v.currentTime,
            of: Number.isFinite(v.duration) ? v.duration : (w.duration ?? 0),
          };
          if (v.videoWidth === 0 && v.currentTime > start + 2) {
            v.pause();
            setProblem({ text: null });
          }
        }}
        onPause={() => {
          setBar(true);
          save();
        }}
        onError={() => void failed()}
        onEnded={() => {
          save();
          if (w.next) setNextIn(8);
        }}
      >
        {w.subtitles.map((s, i) => (
          <track
            key={s.url}
            kind="subtitles"
            src={s.url}
            label={s.label}
            srcLang={s.lang || 'und'}
            default={
              i ===
              Math.max(
                0,
                w.subtitles.findIndex((x) => x.lang === 'en'),
              )
            }
          />
        ))}
      </video>
      {problem && (
        <CantPlay
          w={w}
          problem={problem.text}
          retry={() => {
            setProblem(null);
            setAttempt((n) => n + 1);
          }}
        />
      )}
      <div
        className={`absolute inset-x-0 top-0 flex items-center gap-2 bg-linear-to-b from-[rgb(0_0_0/0.8)] to-transparent px-3 pt-[calc(8px+env(safe-area-inset-top))] pb-8 text-[#f2efe8] transition-opacity duration-200 ${bar || problem ? '' : 'pointer-events-none opacity-0'}`}
      >
        <button
          type="button"
          className="btn-icon text-[#f2efe8]!"
          aria-label="Back"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft size={22} />
        </button>
        <h1 className="m-0 min-w-0 truncate text-base font-bold">
          {w.title.title}
          {w.label && (
            <span className="facts font-normal opacity-80">
              {' '}
              {[w.label, named && w.name].filter(Boolean).join(' · ')}
            </span>
          )}
        </h1>
      </div>
      {nextIn !== null && w.next && (
        <div className="panel absolute right-6 bottom-24 grid w-80 max-w-[calc(100vw-48px)] gap-3 p-4">
          <p className="m-0" role="status">
            <span className="sr-only">{w.next.label} starts in a few seconds.</span>
            <span aria-hidden="true">
              {w.next.label} starts in {nextIn}
            </span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-solid"
              onClick={() => navigate(`/watch/${w.next?.file}`, { replace: true })}
            >
              Play now
            </button>
            <button type="button" className="btn" onClick={() => setNextIn(null)}>
              Stay here
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function WatchPage() {
  // The dark one.
  useWorld('movie');
  const file = Number(useParams().file);
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ['watch', file],
    queryFn: () => api.watch(file),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  useEffect(
    () => () => {
      // The last position was sent a moment ago.
      setTimeout(() => void refresh(client), 300);
    },
    [client],
  );
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  return (
    <main className="text-text">
      <title>{data ? data.title.title : 'Trio'}</title>
      {data ? <Stage key={file} w={data} /> : <div className="fixed inset-0 bg-black" />}
    </main>
  );
}
