import {
  createEntity,
  createEntityExecutor,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  CLAIM_ENTITY_NAME,
  CLAIM_SOURCE_VALUES,
  CLAIM_STATUS_VALUES,
  PLACEMENT_NAME_MAX_LENGTH,
  TRANSACTION_UNIQUE_CONSTRAINT,
} from "./constants.ts";

const systemIdentifier = { personal: false, reason: "is_system_identifier" } as const;

export const adRewardClaimEntity = createEntity({
  name: CLAIM_ENTITY_NAME,
  description:
    "One rewarded-ad claim of a user on a placement. It starts open, becomes confirmed when AdMob's signed callback for its id arrives (or at once when the app says the user needs no video) and is rejected when it expires first. Limit and cooldown of a placement are counted from these rows.",
  fields: {
    userId: createTextField({ ...systemIdentifier, required: true }),
    placement: createTextField({
      ...systemIdentifier,
      required: true,
      maxLength: PLACEMENT_NAME_MAX_LENGTH,
    }),
    status: createSelectField({ options: CLAIM_STATUS_VALUES, required: true }),
    source: createSelectField({ options: CLAIM_SOURCE_VALUES }),
    startedAt: createTimestampField({ required: true }),
    resolvedAt: createTimestampField(),
    transactionId: createTextField(systemIdentifier),
    rejectionReason: createTextField({
      personal: false,
      reason: "is_business_data",
    }),
  },
  indexes: [
    {
      name: TRANSACTION_UNIQUE_CONSTRAINT,
      columns: ["tenantId", "transactionId"],
      unique: true,
    },
    {
      name: "ad_reward_claim_user_placement_started",
      columns: ["tenantId", "userId", "placement", "startedAt"],
    },
  ],
});

export const { executor: adRewardClaimExecutor } = createEntityExecutor(adRewardClaimEntity);
