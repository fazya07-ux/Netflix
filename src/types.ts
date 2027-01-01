export type FtpSourceId = 'dhakaflix' | 'ebox' | 'ftp';

export type MediaKind = 'Movie' | 'Series';

export interface FtpSourceDefinition {
  id: FtpSourceId;
  name: string;
  shortName: string;
  color: string;
  baseUrl?: string;
  description: string;
}

export interface SubtitleResult {
  id: string;
  provider: string;
  language: string;
  langCode: string;
  label: string;
  url: string;
  format: 'srt' | 'vtt';
  isDirectFtp?: boolean;
  externalOnly?: boolean;
}

export interface MediaTitle {
  id: string;
  title: string;
  kind: MediaKind;
  year: number;
  runtime: string;
  rating: string;
  genre: string;
  synopsis: string;
  serviceId: FtpSourceId;
  directUrl?: string;
  ftpPath?: string;
  subtitlePath?: string;
  subtitleUrl?: string;
  sourcePortal?: string;
  quality?: string;
  backdropUrl?: string;
  posterUrl?: string;
  palette: [string, string];
  isHero?: boolean;
  progressPercent?: number;
  imdbId?: string;
  imdbRating?: number | null;
}

export interface RottenTomatoesScore {
  found: boolean;
  score: number | null;
  certified: boolean;
  sentiment: 'POSITIVE' | 'NEGATIVE' | null;
  url: string | null;
  releaseYear: number | null;
}

export interface ImdbEntry {
  imdbId: string;
  title: string;
  kind: MediaKind;
  year: number | null;
  releaseInfo: string;
  released: string | null;
  imdbRating: number | null;
  rtScore?: RottenTomatoesScore | null;
  runtime: string | null;
  genres: string[];
  synopsis: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  cast?: string[];
}

export interface ImdbFeedResponse {
  updatedAt: number;
  heroItems: ImdbEntry[];
  trendingMovies: ImdbEntry[];
  trendingSeries: ImdbEntry[];
  upcomingMovies: ImdbEntry[];
  upcomingSeries: ImdbEntry[];
  topRatedMovies: ImdbEntry[];
  topRatedSeries: ImdbEntry[];
  action: ImdbEntry[];
  sciFi: ImdbEntry[];
  thriller: ImdbEntry[];
  drama: ImdbEntry[];
}

export interface StreamingTrendingResponse {
  updatedAt: number;
  country: string;
  netflix: ImdbEntry[];
  disney: ImdbEntry[];
  hulu: ImdbEntry[];
  prime: ImdbEntry[];
}

export interface BackendRecommendationsResponse {
  updatedAt: number;
  country: string;
  signalCount: number;
  pickedForYou: ImdbEntry[];
  becauseYouLiked: {
    anchorTitle: string;
    items: ImdbEntry[];
  } | null;
}

export interface HttpIndexPortal {
  key?: string;
  id: FtpSourceId;
  label: string;
  baseUrl: string;
  category?: 'english-movies' | 'tv-series' | 'hindi-movies' | 'general';
  description: string;
  networkNote: string;
  isLanPrivate: boolean;
}

export interface ParsedIndexFolder {
  name: string;
  url: string;
}

export interface ParsedIndexFile {
  name: string;
  title: string;
  year: number | null;
  quality: string | null;
  kind: MediaKind;
  url: string;
  ext: string;
  mime: string;
  subtitleUrl?: string;
  subtitleName?: string;
}

export interface ParsedSubtitleFile {
  name: string;
  url: string;
  ext: string;
}

export interface FtpServerProfile {
  id: string;
  label: string;
  host: string;
  port: number;
  user: string;
  secure: boolean;
  defaultPath: string;
}

export interface FtpFolderEntry {
  name: string;
  path: string;
  modifiedAt: string;
}

export interface FtpFileEntry {
  name: string;
  path: string;
  size: number;
  mime: string;
  isVideo: boolean;
  isSubtitle: boolean;
  subtitlePath?: string;
  modifiedAt: string;
}

export interface ActiveFtpSession {
  token: string;
  host: string;
  port: number;
  user: string;
  secure: boolean;
  currentPath: string;
  folders: FtpFolderEntry[];
  files: FtpFileEntry[];
}

export type InteractionType =
  | 'watch'
  | 'progress'
  | 'like'
  | 'dislike'
  | 'list'
  | 'inspect';

export interface WatchEvent {
  id: string;
  titleId: string;
  titleName: string;
  type: InteractionType;
  value?: number;
  timestamp: number;
}

export interface TasteInsight {
  key: string;
  label: string;
  category: 'Genre' | 'Source' | 'Format' | 'Era';
  weight: number;
  normalized: number;
}

export interface OpenSourceReference {
  name: string;
  repo: string;
  url: string;
  role: string;
  license: string;
}

export interface WatchedFileRecord {
  key: string;
  title: string;
  fileName: string;
  source: string;
  ftpPath?: string;
  imdbId?: string;
  progressPercent: number;
  completed: boolean;
  lastWatchedAt: number;
}

export interface WatchVaultPayload {
  schemaVersion: number;
  updatedAt: number;
  watchedFiles: Record<string, WatchedFileRecord>;
  catalog: MediaTitle[];
  events: WatchEvent[];
  likedIds: string[];
  dislikedIds: string[];
  myListIds: string[];
  imdbLikedItems: ImdbEntry[];
  imdbDislikedItems: ImdbEntry[];
  imdbWatchedItems: ImdbEntry[];
}

export interface WatchVaultStatus {
  mode: 'env_secret' | 'claimed_passphrase' | 'unclaimed';
  hasSavedHistory: boolean;
  updatedAt: number | null;
  watchedFileCount: number;
}

export interface TvRemoteState {
  title: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  subtitlesOn: boolean;
  view: 'home' | 'player' | 'search';
}

export type RemoteCommandType =
  | 'play'
  | 'pause'
  | 'toggle'
  | 'seek'
  | 'volume'
  | 'mute'
  | 'subtitles'
  | 'fullscreen'
  | 'back'
  | 'nav'
  | 'search'
  | 'cast';

export interface RemoteCommandPayload {
  delta?: number;
  time?: number;
  value?: number;
  dir?: 'up' | 'down' | 'left' | 'right' | 'ok';
  query?: string;
  title?: string;
  url?: string;
  subtitleUrl?: string;
  kind?: MediaKind;
  year?: number;
}

export interface RemoteServerInfo {
  port: number;
  lanIps: string[];
  tvUrls: string[];
  activeRooms: number;
}

export interface ResolvedEpisode {
  index: number;
  label: string;
  season: number | null;
  episode: number | null;
  fileName: string;
  title: string;
  streamUrl: string;
  rawUrl?: string;
  ftpPath?: string;
  subtitleUrl?: string;
}
