/** Adding a library folder: type or browse to it, see what is in it, say what it holds. */
import { ArrowUp, Folder, HardDrive } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { api } from '../api/client';
import type { FolderCheck, FolderKind } from '../api/types';
import { plural } from '../lib/format';
import { Choice, Dialog, Toggle } from './Parts';

export const HOLDS: { value: FolderKind; label: string }[] = [
  { value: 'auto', label: 'A mix' },
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV' },
  { value: 'anime', label: 'Anime' },
];

/** Browses the folders of the computer. (A web page can't ask Windows for a real path.) */
function FolderPicker({
  start,
  onPick,
  onClose,
}: {
  start: string;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState<string | null>(start || null);
  const { data, error, isPending } = useQuery({
    queryKey: ['folders', at],
    queryFn: () => api.listFolders(at, at === start),
    retry: false,
    staleTime: 0,
  });
  const go = (path: string | null) => {
    setAt(path);
    list.current?.focus();
  };
  return (
    <Dialog title="Choose a folder" onClose={onClose}>
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          className="btn-icon"
          aria-label="Up one level"
          disabled={at === null || isPending}
          onClick={() => go(data?.parent ?? null)}
        >
          <ArrowUp size={20} />
        </button>
        <p className="m-0 min-w-0 font-bold break-all" aria-live="polite">
          {data?.path ?? at ?? 'This computer'}
        </p>
      </div>
      <ul
        ref={list}
        tabIndex={-1}
        aria-label="Folders"
        className="m-0 h-80 list-none overflow-y-auto border-2 border-line p-1 outline-none"
      >
        {isPending && <li className="p-3 text-soft">Loading…</li>}
        {error && <li className="p-3 text-danger">{error.message}</li>}
        {data?.folders.length === 0 && <li className="p-3 text-soft">No folders in here.</li>}
        {data?.folders.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-3 px-3 text-left hover:bg-raised-2"
              onClick={() => go(f.path)}
            >
              {at === null ? (
                <HardDrive size={20} aria-hidden className="shrink-0 text-soft" />
              ) : (
                <Folder size={20} aria-hidden className="shrink-0 text-soft" />
              )}
              <span className="min-w-0 break-all">{f.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn-solid mt-4"
        disabled={!data?.path}
        onClick={() => {
          if (data?.path) onPick(data.path);
          onClose();
        }}
      >
        Use this folder
      </button>
    </Dialog>
  );
}

export function AddFolder({
  button = 'Add folder',
  onAdded,
}: {
  button?: string;
  onAdded: () => void;
}) {
  const [path, setPath] = useState('');
  const [picking, setPicking] = useState(false);
  const [check, setCheck] = useState<FolderCheck | null>(null);
  const [kind, setKind] = useState<FolderKind>('auto');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const attempt = async (run: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const look = (at: string) =>
    attempt(async () => {
      setCheck(null);
      const found = await api.checkFolder(at);
      setPath(found.path);
      setCheck(found);
      // A folder's own name often says it.
      const name = found.path.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
      setKind(
        /anime/i.test(name)
          ? 'anime'
          : /movie|film/i.test(name)
            ? 'movie'
            : /\btv\b|series|shows|drama/i.test(name)
              ? 'tv'
              : 'auto',
      );
    });
  const add = () =>
    attempt(async () => {
      if (!check) return;
      await api.addFolder({ path: check.path, kind, sameDrive: agreed });
      setPath('');
      setCheck(null);
      onAdded();
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (path.trim()) void look(path.trim());
  };
  return (
    <div className="grid gap-4">
      <form className="grid gap-1.5" onSubmit={submit}>
        <label htmlFor="new-folder" className="font-bold">
          Folder with videos
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="new-folder"
            className="field flex-1 basis-60"
            placeholder="D:\Movies or \\NAS\media"
            value={path}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="folder-result"
            onChange={(e) => {
              setPath(e.target.value);
              setCheck(null);
              setError(null);
            }}
          />
          <button type="button" className="btn" onClick={() => setPicking(true)}>
            Browse
          </button>
          <button
            type="submit"
            className={check ? 'btn' : 'btn-solid'}
            disabled={busy || !path.trim()}
          >
            {busy && !check ? 'Looking…' : 'Check'}
          </button>
        </div>
      </form>
      <div id="folder-result" aria-live="polite">
        {error && <p className="m-0 text-danger">{error}</p>}
        {check && (
          <p className="m-0" data-testid="folder-check">
            {check.videos
              ? `${check.more ? 'More than ' : ''}${plural(check.videos, 'video')} found.`
              : 'No videos found in there. You can still add it.'}
          </p>
        )}
      </div>
      {check && (
        <div className="grid justify-items-start gap-3">
          <div className="grid gap-1.5">
            <p className="m-0 font-bold">What does it hold?</p>
            <Choice label="What does it hold?" value={kind} options={HOLDS} onChange={setKind} />
          </div>
          {check.sameDrive && (
            <Toggle checked={agreed} onChange={setAgreed}>
              Allow it, although Trio keeps its own data on this drive
              <span className="block text-sm text-soft">
                Your videos are only ever read. This is one more lock taken off, not all of them.
              </span>
            </Toggle>
          )}
          <button
            type="button"
            className="btn-solid"
            disabled={busy || (check.sameDrive && !agreed)}
            onClick={() => void add()}
          >
            {button}
          </button>
        </div>
      )}
      {picking && (
        <FolderPicker
          start={path}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPath(p);
            void look(p);
          }}
        />
      )}
    </div>
  );
}
