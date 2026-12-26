import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { useSession, useToasts } from '../src/lib/store';
import { reset, server } from './server';

// What a real browser has, and jsdom doesn't.
class NoMedia extends EventTarget {
  readonly matches = false;
  constructor(readonly media: string) {
    super();
  }
}
Object.assign(window, { matchMedia: (query: string) => new NoMedia(query), scrollTo() {} });
Object.assign(HTMLMediaElement.prototype, { pause() {} });
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true;
  },
  close(this: HTMLDialogElement) {
    const was = this.open;
    this.open = false;
    if (was) this.dispatchEvent(new Event('close'));
  },
});

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  reset();
  localStorage.clear();
  useToasts.setState({ items: [], dialogs: 0 });
  useSession.setState({ signedIn: null, ended: false });
  document.documentElement.removeAttribute('data-remote');
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
