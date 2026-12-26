/** The shapes the app is made of: a circle for films, a square for TV, a triangle for anime. */
import { type CSSProperties, useState } from 'react';
import { img } from '../api/client';
import type { Card, Kind } from '../api/types';

export function Shape({ kind }: { kind: Kind }) {
  return <span aria-hidden="true" data-shape={kind} className="shape" />;
}

/** The logo. */
export function Mark({ className = 'h-6.25' }: { className?: string }) {
  return (
    <svg viewBox="0 0 75 25" className={className} aria-hidden="true">
      <circle cx="12.5" cy="12.5" r="12.5" fill="#ee4229" />
      <path d="M25 0h25v25H25z" fill="#1c8a69" />
      <path d="M62.5 0 75 25H50z" fill="#f3bd00" />
    </svg>
  );
}

/** How far along: the shape of the section, filling up. */
export function Gauge({ kind, part, size }: { kind: Kind; part: number; size?: number }) {
  const shown = part > 0 ? Math.max(0.06, Math.min(1, part)) : 0;
  return (
    <span
      aria-hidden="true"
      data-kind={kind}
      className="gauge"
      style={{ '--part': shown, ...(size ? { width: size, height: size } : {}) } as CSSProperties}
    />
  );
}

/**
 * A big picture in the shape of its section, cut around what matters in it. Without a picture, the
 * whole poster stands in front of the plain shape.
 */
export function Cut({
  of: t,
  picture,
  className = '',
}: {
  of: Pick<Card, 'kind' | 'poster'>;
  picture: number | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const high = t.kind === 'anime' ? 870 : 1000;
  return (
    <span data-kind={t.kind} className={`cut ${className}`}>
      {picture && !failed ? (
        <img
          src={img(picture, t.kind === 'anime' ? 'triangle' : 'square')}
          alt=""
          width={1000}
          height={high}
          fetchPriority="high"
          onError={() => setFailed(true)}
        />
      ) : t.poster ? (
        <img
          src={img(t.poster, 480)}
          alt=""
          width={480}
          height={720}
          className="whole"
          onError={(e) => {
            e.currentTarget.style.visibility = 'hidden';
          }}
        />
      ) : null}
    </span>
  );
}
