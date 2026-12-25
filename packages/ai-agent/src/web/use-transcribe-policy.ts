import { useQuery } from "@cosmicdrift/kumiko-renderer";
import { TRANSCRIBE_POLICY_QN } from "../constants.ts";

export type TranscribePolicy = {
  readonly enabled: boolean;
  readonly streaming: boolean;
  /** The policy query has not answered yet; `enabled` is false until it does. */
  readonly loading: boolean;
};

export function useTranscribePolicy(): TranscribePolicy {
  const policy = useQuery<{ readonly enabled: boolean; readonly streaming: boolean }>(
    TRANSCRIBE_POLICY_QN,
    {},
  );
  return {
    enabled: policy.data?.enabled === true,
    streaming: policy.data?.streaming === true,
    loading: policy.loading,
  };
}
