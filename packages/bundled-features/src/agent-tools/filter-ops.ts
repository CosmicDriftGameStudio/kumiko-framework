export const FILTER_OPS = [
  "eq",
  "ne",
  "lt",
  "gt",
  "lte",
  "gte",
  "in",
  "containsIgnoreCase",
] as const;

export { isPlainObject as isRecord } from "@cosmicdrift/kumiko-types/type-guards";
