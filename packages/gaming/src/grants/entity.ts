import {
  createBigIntField,
  createEntity,
  createEntityExecutor,
  createJsonbField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

export const GAME_GRANTS_FEATURE = "game-grants";
export const GAME_GRANT_ENTITY_NAME = "game-grant";

export const GameGrantStatuses = {
  waiting: "waiting",
  claimed: "claimed",
  withdrawn: "withdrawn",
} as const;
export type GameGrantStatus = (typeof GameGrantStatuses)[keyof typeof GameGrantStatuses];

export const GAME_RECEIPT_ENTITY_NAME = "game-grant-receipt";

export const PurchasePlatforms = { ios: "ios", android: "android" } as const;
export type PurchasePlatform = (typeof PurchasePlatforms)[keyof typeof PurchasePlatforms];

export const PurchaseEnvironments = { production: "production", sandbox: "sandbox" } as const;
export type PurchaseEnvironment = (typeof PurchaseEnvironments)[keyof typeof PurchaseEnvironments];

/** "regular" was paid for; nothing was paid for the other kinds. */
export const PurchaseKinds = {
  regular: "regular",
  test: "test",
  promo: "promo",
  rewarded: "rewarded",
} as const;
export type PurchaseKind = (typeof PurchaseKinds)[keyof typeof PurchaseKinds];

export const PurchaseStates = {
  /** Reported by the store, credited to nobody yet. */
  open: "open",
  redeemed: "redeemed",
  refunded: "refunded",
  refundReversed: "refund-reversed",
} as const;
export type PurchaseState = (typeof PurchaseStates)[keyof typeof PurchaseStates];

/** Starts the source of every grant of a purchase; `give` and `withdraw` refuse such sources. */
export const PURCHASE_SOURCE_PREFIX = "purchase:";

// A character takes up to three bytes, and an entry of the unique index at most about 2700.
export const MAX_GRANT_SOURCE_LENGTH = 800;

export const MAX_GRANT_RECEIPT_LENGTH = MAX_GRANT_SOURCE_LENGTH - PURCHASE_SOURCE_PREFIX.length;

// The reason also keeps these fields out of webhooks: they identify a store purchase.
const STORE_CREDENTIAL = "may_hold_a_store_purchase_token";

export const gameGrantEntity = createEntity({
  name: GAME_GRANT_ENTITY_NAME,
  description:
    "Something a player is owed exactly once, identified by its source: a reward, the content of a purchase, a gift of the operator. It waits until the player claims it; a withdrawn one (refund) stays so that the same source is never given again.",
  fields: {
    userId: createTextField({ required: true, personal: "ref" }),
    source: createTextField({
      required: true,
      maxLength: MAX_GRANT_SOURCE_LENGTH,
      personal: false,
      reason: STORE_CREDENTIAL,
    }),
    content: createJsonbField({ personal: false, reason: "is_business_data" }),
    status: createSelectField({
      options: [GameGrantStatuses.waiting, GameGrantStatuses.claimed, GameGrantStatuses.withdrawn],
      required: true,
    }),
    // stays set on a withdrawn grant: tells whether the player had already received it
    claimedAt: createTimestampField(),
  },
  indexes: [
    {
      name: "game_grant_user_source_unique",
      columns: ["tenantId", "userId", "source"],
      unique: true,
    },
    { name: "game_grant_source", columns: ["tenantId", "source"] },
    { name: "game_grant_user_status", columns: ["tenantId", "userId", "status"] },
  ],
});

export const { executor: gameGrantExecutor, table: gameGrantTable } =
  createEntityExecutor(gameGrantEntity);

export const gameReceiptEntity = createEntity({
  name: GAME_RECEIPT_ENTITY_NAME,
  description:
    "A store receipt of a purchase, once per tenant: who it was credited to and whether the store refunded it. It outlives the player's account without the player, so that a receipt never pays out twice.",
  fields: {
    userId: createTextField({ personal: "ref" }),
    // set without userId: credited to a player whose account is gone
    givenAt: createTimestampField(),
    refundedAt: createTimestampField(),
    // set: the refund of `refundedAt` was taken back
    reversedAt: createTimestampField(),
    platform: createSelectField({
      options: [PurchasePlatforms.ios, PurchasePlatforms.android],
    }),
    productId: createTextField({ personal: false, reason: "is_business_data" }),
    // the store's order or transaction id: finds a taken-over purchase whose token is unknown
    transactionId: createTextField({ personal: false, reason: STORE_CREDENTIAL }),
    // thousandths of the currency unit pass 32 bits for some currencies
    priceMilliunits: createBigIntField(),
    currency: createTextField({ personal: false, reason: "is_business_data" }),
    environment: createSelectField({
      options: [PurchaseEnvironments.production, PurchaseEnvironments.sandbox],
    }),
    purchaseKind: createSelectField({
      options: [
        PurchaseKinds.regular,
        PurchaseKinds.test,
        PurchaseKinds.promo,
        PurchaseKinds.rewarded,
      ],
    }),
    // hash of the receipt, which is never stored: on Google Play it holds the purchase token
    purchaseId: createTextField({ required: true, personal: false, reason: "is_business_data" }),
    // follows from the three times above, stored to filter by it
    state: createSelectField({
      options: [
        PurchaseStates.open,
        PurchaseStates.redeemed,
        PurchaseStates.refunded,
        PurchaseStates.refundReversed,
      ],
    }),
    // time of the purchase record and its id in one column, so that pages have one sort key
    recordedKey: createTextField({ personal: false, reason: "is_business_data" }),
  },
  indexes: [
    { name: "game_grant_receipt_unique", columns: ["tenantId", "purchaseId"], unique: true },
    { name: "game_grant_receipt_user", columns: ["tenantId", "userId"] },
    { name: "game_grant_receipt_transaction", columns: ["tenantId", "transactionId"] },
    { name: "game_grant_receipt_recorded", columns: ["tenantId", "recordedKey"] },
  ],
});

export const { executor: gameReceiptExecutor, table: gameReceiptTable } =
  createEntityExecutor(gameReceiptEntity);
