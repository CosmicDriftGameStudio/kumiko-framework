import {
  createEntity,
  createEntityExecutor,
  createSystemUser,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { type GrantedEventPayload, grantedEventSchema } from "../claim-grant.ts";
import { GRANTED_EVENT_QN } from "../constants.ts";
import { createAdReward } from "../feature.ts";
import { createAdmobTestSigner } from "../testing.ts";

export const AD_UNIT = "ca-app-pub-3940256099942544/5224354917";

const rewardEntity = createEntity({
  name: "test-reward",
  description: "A reward the test app books for a granted claim.",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "is_system_identifier" }),
    claimId: createTextField({ required: true, personal: false, reason: "is_system_identifier" }),
  },
});
export const { executor: rewards } = createEntityExecutor(rewardEntity);

export const BookingModes = { ok: "ok", fails: "fails", throws: "throws" } as const;
export const booking: {
  mode: (typeof BookingModes)[keyof typeof BookingModes];
  skipsVideo: boolean;
} = { mode: BookingModes.ok, skipsVideo: false };
export const hookClaims: GrantedEventPayload[] = [];
export const granted: GrantedEventPayload[] = [];

export const signer = createAdmobTestSigner();

export const ads = createAdReward({
  placements: {
    single: {
      limit: { max: 1, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: AD_UNIT },
    },
  },
  fetchVerifierKeys: signer.fetchVerifierKeys,
  skipsVideo: async () => booking.skipsVideo,
  // Writes first and fails afterwards, so that only a rollback can remove the reward.
  rewards: {
    single: async (ctx, claim) => {
      hookClaims.push(claim);
      const booked = await rewards.create(
        { userId: claim.userId, claimId: claim.claimId },
        createSystemUser(ctx.user.tenantId),
        ctx.db,
      );
      if (!booked.isSuccess) return booked;
      if (booking.mode === BookingModes.throws) throw new Error("booking failed");
      if (booking.mode === BookingModes.fails) {
        return writeFailure(new ConflictError({ message: "booking_failed" }));
      }
      return undefined;
    },
  },
});

export const rewardApp = defineFeature("ad-reward-test-app", (r) => {
  r.requires({ features: ["ad-reward"] });
  r.entity(rewardEntity);
  r.multiStreamProjection({
    name: "collect-granted",
    apply: {
      [GRANTED_EVENT_QN]: async (event) => {
        granted.push(grantedEventSchema.parse(event.payload));
      },
    },
  });
});
