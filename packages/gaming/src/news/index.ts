export type { PageRequest } from "../paging.ts";
export {
  GAME_NEWS_ENTITY_NAME,
  GAME_NEWS_FEATURE,
  GAME_NEWS_READ_ENTITY_NAME,
  gameNewsEntity,
  gameNewsReadEntity,
} from "./entity.ts";
export {
  createGameNews,
  type GameNews,
  NEWS_FALLBACK_LANGUAGE,
  NEWS_SOURCE_PREFIX,
  type NewsContext,
  type NewsDraft,
  type NewsEntry,
  type NewsPage,
  type NewsState,
  NewsStates,
  type NewsText,
  type NewsTexts,
  newsSource,
  type VisibleNews,
} from "./game-news.ts";
export {
  gameNewsApprovalDeleteHook,
  gameNewsApprovalExportHook,
  gameNewsReadDeleteHook,
  gameNewsReadExportHook,
  gameNewsUserDataFeature,
} from "./user-data-feature.ts";
