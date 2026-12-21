import { describe, expect, test } from "bun:test";
import { eventSchemaFingerprintsOf } from "@cosmicdrift/kumiko-framework/db";
import { createChannelWhatsappFeature } from "../feature.ts";

const EARLIER_FINGERPRINTS = {
  "channel-whatsapp:event:message-received":
    "7fc57c8d9c2b7664b7bd68caed8c68fc2450814dd8f7c4e75c11b879ff0a7e63",
  "channel-whatsapp:event:status-updated":
    "cba016188aec7fd0c95709bfd1941f7fc3e5e6d6e10cb459edafae16c49c519e",
  "channel-whatsapp:event:throttled":
    "94d843414cdfcac985fbd084dab890a81f8ae4c8d6ccabb01d252fba1c7040d9",
};

describe("whatsapp event schemas", () => {
  test("apps that recorded the earlier form take the current one without a version raise", () => {
    const { fingerprints, compatible } = eventSchemaFingerprintsOf([
      createChannelWhatsappFeature(),
    ]);
    for (const [name, earlier] of Object.entries(EARLIER_FINGERPRINTS)) {
      const current = fingerprints[name]?.fingerprint;
      expect(current).toBeDefined();
      expect(compatible[name]?.from).toEqual([earlier]);
      expect(compatible[name]?.to).toBe(current);
    }
  });
});
