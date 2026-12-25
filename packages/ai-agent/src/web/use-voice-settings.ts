import { useMutation, useQuery } from "@cosmicdrift/kumiko-renderer";
import { useState } from "react";
import { HANDS_FREE_CONFIG_KEY, SEND_AFTER_DICTATION_CONFIG_KEY } from "../constants.ts";

type ConfigValues = Readonly<Record<string, { readonly value?: unknown }>>;

export type UserFlag = {
  readonly enabled: boolean;
  readonly setEnabled: (next: boolean) => void;
};

export type VoiceSettings = {
  readonly sendAfterDictation: UserFlag;
  readonly handsFree: UserFlag;
};

type FlagKey = typeof SEND_AFTER_DICTATION_CONFIG_KEY | typeof HANDS_FREE_CONFIG_KEY;

/** The user's voice opt-ins: one config read, optimistic writes. */
export function useVoiceSettings(): VoiceSettings {
  const values = useQuery<ConfigValues>("config:query:values", {});
  const write = useMutation("config:write:set");
  const [overrides, setOverrides] = useState<Readonly<Partial<Record<FlagKey, boolean>>>>({});

  const flag = (key: FlagKey): UserFlag => ({
    enabled: overrides[key] ?? values.data?.[key]?.value === true,
    setEnabled: (next) => {
      setOverrides((current) => ({ ...current, [key]: next }));
      void write.mutate({ key, value: next, scope: "user" }).then((result) => {
        if (!result.isSuccess) {
          setOverrides((current) => {
            const { [key]: _dropped, ...rest } = current;
            return rest;
          });
        }
      });
    },
  });

  return {
    sendAfterDictation: flag(SEND_AFTER_DICTATION_CONFIG_KEY),
    handsFree: flag(HANDS_FREE_CONFIG_KEY),
  };
}
