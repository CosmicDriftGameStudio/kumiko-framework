import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";

/** A record text as shown: erased personal data reads as such, never as its raw marker. */
export function shownText(translate: (key: string) => string, value: string): string {
  return value === PII_ERASED_SENTINEL ? translate("kumiko.pii.erased") : value;
}
