import type { IconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { CardOptions } from "../card-options.ts";

// Card header counterpart of Section's `icon` and `titleOnNarrow`, so switching a screen to
// `sectionStyle: "cards"` keeps both.
export function cardTitleOptions(section: {
  readonly titleOnNarrow?: false;
  readonly icon?: IconKey;
}): Pick<CardOptions, "titleIcon" | "titleOnNarrow"> {
  return {
    ...(section.icon !== undefined && { titleIcon: section.icon }),
    ...(section.titleOnNarrow === false && { titleOnNarrow: false as const }),
  };
}
