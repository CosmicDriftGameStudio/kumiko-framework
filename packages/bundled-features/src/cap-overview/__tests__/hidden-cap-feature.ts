import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { withCapEnforcement } from "../../cap-counter/with-cap-enforcement.ts";

export const USE_HIDDEN = "hidden-cap:write:use";
// Distinctive on purpose: the test asserts this number never appears as a limit in the response.
export const HIDDEN_LIMIT = 7;
export const hiddenUses = { count: 0 };

export const hiddenCapFeature = defineFeature("hidden-cap", (r) => {
  r.writeHandler(
    withCapEnforcement(
      {
        name: "use",
        schema: z.object({}),
        access: { roles: ["TenantAdmin"] },
        handler: async () => {
          hiddenUses.count += 1;
          return { isSuccess: true as const, data: {} };
        },
      },
      () => ({
        capName: "hidden",
        periodStartIso: "2026-09-01T00:00:00Z",
        limit: HIDDEN_LIMIT,
        profile: "hardSlot",
        notify: () => {},
      }),
    ),
  );
});
