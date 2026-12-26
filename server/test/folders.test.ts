import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { checkFolder, listFolders } from '../src/fs/choose-folder.js';
import { BadSetting } from '../src/fs/config.js';
import { webFiles } from '../src/fs/web-files.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mc-folders-'));
const films = path.join(tmp, 'Films');
mkdirSync(path.join(films, 'Old'), { recursive: true });
writeFileSync(path.join(films, 'a.mkv'), 'x');
writeFileSync(path.join(films, 'Old', 'b.mkv'), 'x');
writeFileSync(path.join(films, 'notes.txt'), 'x');
const app = path.join(tmp, 'app');
const pages = path.join(tmp, 'pages');
mkdirSync(pages);
writeFileSync(path.join(pages, 'index.html'), 'x');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const cfg = { folders: [], videoExtensions: ['.mkv'], dataDir: path.join(tmp, 'data') };

it('says what is in a folder, and that the app’s data is on the same drive', async () => {
  const c = await checkFolder(films, cfg, app);
  expect(c).toMatchObject({ videos: 2, more: false, sameDrive: true });
});

it.each([
  ['nothing typed', ''],
  ['no such folder', path.join(tmp, 'nowhere')],
  ['not a whole path', 'Films'],
])('refuses %s', async (_, folder) => {
  await expect(checkFolder(folder, cfg, app)).rejects.toBeInstanceOf(BadSetting);
});

it('refuses a folder that is in the list already, or in one that is', async () => {
  const folder = { path: films, name: 'Films', kind: 'auto', sameDrive: true } as const;
  for (const f of [films, path.join(films, 'Old')]) {
    await expect(checkFolder(f, { ...cfg, folders: [folder] }, app)).rejects.toThrow();
  }
});

it('lists folders to choose from', async () => {
  expect((await listFolders(films)).folders.map((f) => f.name)).toEqual(['Old']);
  expect((await listFolders(path.join(films, 'gone'), true)).path).toBe(
    (await listFolders(films)).path,
  );
  expect((await listFolders(null)).path === null || process.platform !== 'win32').toBe(true);
});

it('serves the pages of the app, and nothing beside them', async () => {
  const read = webFiles(pages);
  expect(await read('/index.html')).toBeTruthy();
  expect(await read('/../secret.txt')).toBeNull();
});
