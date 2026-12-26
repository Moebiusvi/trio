/** The API contract, taken straight from the server so the two can't drift apart. */
export type {
  Card,
  EpisodeInfo,
  FileInfo,
  Home,
  PersonInfo,
  SeasonInfo,
  TitleDetail,
  UpNext,
} from '../../../server/src/db/library.js';
export type { FolderCheck, FolderList } from '../../../server/src/fs/choose-folder.js';
export type { AdultMode, FolderKind, Kind } from '../../../server/src/fs/config.js';
export type {
  FolderState,
  PlayResult,
  SettingsState,
  SourceHit,
} from '../../../server/src/server/app.js';
export type { RemoteState, SignInProblem } from '../../../server/src/server/remote.js';
export type { Watch } from '../../../server/src/server/shared.js';
export type { UpdateState } from '../../../server/src/server/updater.js';

import type { Status as FullStatus } from '../../../server/src/server/app.js';

/** A phone only gets the first three. */
export type Status = Pick<FullStatus, 'revision' | 'setup' | 'browserOnly'> & Partial<FullStatus>;
