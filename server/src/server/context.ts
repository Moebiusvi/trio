/** Everything the running app shares. */
import { type DB, openDb } from '../db/db.js';
import { Library } from '../db/library.js';
import type { AppConfig, ConfigStore, LibraryFolder } from '../fs/config.js';
import { DataFolder } from '../fs/data-folder.js';
import { LibraryReader } from '../fs/library-reader.js';
import { StayAwake } from '../media/stay-awake.js';
import { AniList } from '../meta/anilist.js';
import { Cinemeta } from '../meta/cinemeta.js';
import { Images } from '../meta/images.js';
import type { Sources } from '../meta/match.js';
import { MyAnimeList } from '../meta/myanimelist.js';
import { MyDramaList } from '../meta/mydramalist.js';
import { Tmdb } from '../meta/tmdb.js';
import { TvMaze } from '../meta/tvmaze.js';
import type { FetchLike } from '../meta/types.js';
import { Wikidata } from '../meta/wikidata.js';
import { PackedVideos } from './packed.js';

export interface ContextOptions {
  fetchImpl?: FetchLike;
  /** Tests have only one drive. */
  separateDrive?: boolean;
}

export class Context {
  readonly cfg: AppConfig;
  readonly db: DB;
  readonly library: Library;
  readonly images: Images;
  readonly sources: Sources;
  readonly awake = new StayAwake();
  readonly packed: PackedVideos;
  /** Replaced together when the library folders change: they decide what is protected. */
  storage: DataFolder;
  src: LibraryReader;

  constructor(
    readonly store: ConfigStore,
    private readonly opts: ContextOptions = {},
  ) {
    this.cfg = store.value;
    [this.storage, this.src] = this.guards(this.cfg.folders);
    this.db = openDb(this.storage);
    this.library = new Library(this.db, () => this.cfg.adult);
    this.packed = new PackedVideos(() => this.src, this.cfg.videoExtensions, this.awake);
    const { fetchImpl } = opts;
    this.images = new Images(
      this.db,
      () => this.storage,
      () => this.src,
      fetchImpl,
      (file) => this.packed.input(file),
    );
    const wikidata = new Wikidata(fetchImpl);
    this.sources = {
      tmdb: new Tmdb(() => this.cfg.tmdbKey, fetchImpl),
      tvmaze: new TvMaze(fetchImpl),
      anilist: new AniList(fetchImpl),
      wikidata,
      mydramalist: new MyDramaList(fetchImpl),
      myanimelist: new MyAnimeList(fetchImpl),
      cinemeta: new Cinemeta(wikidata, fetchImpl),
    };
  }

  private guards(folders: LibraryFolder[]): [DataFolder, LibraryReader] {
    const { separateDrive = true } = this.opts;
    return [
      new DataFolder(this.cfg.dataDir, folders, { separateDrive }),
      new LibraryReader(folders),
    ];
  }

  /** Refuses, before anything changes, when a folder would put the data on a protected drive. */
  setFolders(folders: LibraryFolder[]): void {
    const [storage, src] = this.guards(folders);
    this.store.save({ folders });
    this.storage = storage;
    this.src = src;
  }

  close(): void {
    this.awake.stop();
    this.packed.close();
    this.db.close();
  }
}
