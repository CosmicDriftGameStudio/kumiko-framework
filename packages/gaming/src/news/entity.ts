import {
  createEntity,
  createEntityExecutor,
  createJsonbField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

export const GAME_NEWS_FEATURE = "game-news";
export const GAME_NEWS_ENTITY_NAME = "game-news-entry";
export const GAME_NEWS_READ_ENTITY_NAME = "game-news-read";

export const gameNewsEntity = createEntity({
  name: GAME_NEWS_ENTITY_NAME,
  description:
    "A piece of news the operator shows players for a time: title and text in English and further languages, extra data of the game, an optional gift every player collects once, and who approved it. Without an approval it is a draft that no player sees.",
  fields: {
    texts: createJsonbField({ personal: false, reason: "is_business_data" }),
    extra: createJsonbField({ personal: false, reason: "is_business_data" }),
    gift: createJsonbField({ personal: false, reason: "is_business_data" }),
    publishAt: createTimestampField({ required: true }),
    endsAt: createTimestampField({ required: true }),
    approvedAt: createTimestampField(),
    approvedBy: createTextField({ personal: "ref" }),
  },
  indexes: [{ name: "game_news_entry_period", columns: ["tenantId", "endsAt", "publishAt"] }],
});

export const { executor: gameNewsExecutor, table: gameNewsTable } =
  createEntityExecutor(gameNewsEntity);

export const gameNewsReadEntity = createEntity({
  name: GAME_NEWS_READ_ENTITY_NAME,
  description: "That a player has read a piece of news, once per player and entry.",
  fields: {
    userId: createTextField({ required: true, personal: "ref" }),
    newsId: createTextField({ required: true, personal: false, reason: "is_business_data" }),
  },
  indexes: [
    {
      name: "game_news_read_user_news_unique",
      columns: ["tenantId", "userId", "newsId"],
      unique: true,
    },
    { name: "game_news_read_news", columns: ["tenantId", "newsId"] },
  ],
});

export const { executor: gameNewsReadExecutor, table: gameNewsReadTable } =
  createEntityExecutor(gameNewsReadEntity);
