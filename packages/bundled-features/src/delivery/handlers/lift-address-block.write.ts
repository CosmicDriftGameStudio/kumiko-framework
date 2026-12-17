import { access, defineWriteHandler, parseTenantId } from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { setAddressBlock } from "../address-block.ts";

const liftPayloadSchema = z.object({
  addressHash: z.string().min(1),
  tenantId: z.string().min(1),
});

export const liftAddressBlockWrite = defineWriteHandler({
  name: "liftAddressBlock",
  schema: liftPayloadSchema,
  access: { roles: access.systemAdmin },
  agent: { expose: false },
  description:
    "Lifts the block on one mail address in one tenant so mails go to it again; the platform operator decides after the address is fixed or confirmed.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { addressHash, tenantId } = event.payload;
    const tenant = parseTenantId(tenantId);
    if (tenant === null) {
      throw new ValidationError({
        fields: [
          { path: "tenantId", code: "invalid_type", i18nKey: "errors.validation.invalid_type" },
        ],
      });
    }
    const result = await setAddressBlock(
      ctx.systemDb.acknowledgeCrossTenant(
        "a platform operator lifts the block of an address in the tenant named in the request",
      ),
      {
        tenantId: tenant,
        addressHash,
        active: false,
        liftedBy: event.user.id,
      },
    );
    if (!result.isSuccess) return result;
    return { isSuccess: true, data: { addressHash, tenantId } };
  },
});
