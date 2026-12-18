import type { KillSwitchResolver } from "@cosmicdrift/kumiko-bundled-features/delivery";
import * as z from "zod";

export const DELIVERY_KILLED_CHANNELS_ENV = "KUMIKO_DELIVERY_KILLED_CHANNELS";

const ALL_CHANNELS = "*";

export const deliveryKillSwitchEnvSchema = z.object({
  [DELIVERY_KILLED_CHANNELS_ENV]: z
    .string()
    .optional()
    .describe(
      "Emergency stop: comma-separated delivery channel names that send nothing for any tenant, " +
        'including sign-in codes and security mails; "*" stops every channel. Needs a restart.',
    ),
});

/** Names of the stopped channels; `*` means every known channel. Set but without any name aborts the start. */
export function killedChannelsFromEnv(
  raw: string | undefined,
  channelNames: readonly string[],
): readonly string[] | undefined {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return undefined;
  const names = trimmed
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) {
    throw new Error(
      `[runProdApp] ${DELIVERY_KILLED_CHANNELS_ENV} is set to "${trimmed}" but names no channel. ` +
        `Unset it for no stop, list channel names, or use "${ALL_CHANNELS}" for all of them.`,
    );
  }
  if (names.includes(ALL_CHANNELS)) {
    if (names.length > 1) {
      throw new Error(
        `[runProdApp] ${DELIVERY_KILLED_CHANNELS_ENV} mixes "${ALL_CHANNELS}" with channel names: ${trimmed}. ` +
          `Use "${ALL_CHANNELS}" alone or list the names.`,
      );
    }
    return channelNames;
  }
  const unknown = names.filter((name) => !channelNames.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `[runProdApp] ${DELIVERY_KILLED_CHANNELS_ENV} names unknown delivery channel(s): ${unknown.join(", ")}. ` +
        `Known channels: ${channelNames.join(", ") || "(none)"}. Use "${ALL_CHANNELS}" to stop all of them.`,
    );
  }
  return names;
}

export function killSwitchOf(killedNames: readonly string[]): KillSwitchResolver {
  const names = new Set(killedNames);
  return async (_tenantId, channelName) => names.has(channelName);
}
