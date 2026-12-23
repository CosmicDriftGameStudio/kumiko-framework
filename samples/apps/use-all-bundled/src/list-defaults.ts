import type { ListDefaultsOptions } from "@cosmicdrift/kumiko-framework/engine";

export const LIST_DEFAULTS = {
  table: {
    rememberState: true,
    columnPicker: true,
    density: { userChoice: true },
    pinning: true,
    resizing: true,
    export: { xlsx: true },
  },
  pinFirstColumn: true,
} as const satisfies ListDefaultsOptions;
