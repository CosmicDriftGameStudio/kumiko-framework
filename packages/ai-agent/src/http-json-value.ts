import { parseJsonOrThrow, stringifyJson } from "@cosmicdrift/kumiko-framework/utils";

/** A handler result in the JSON form an HTTP client receives. In-process dispatch hands over raw
 *  driver values (a bigint column of an eagerloaded reference is a JS bigint, a timestamp a
 *  Temporal object), which plain JSON.stringify rejects or a schema for JSON input does not accept. */
export function asHttpJsonValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  return parseJsonOrThrow<unknown>(stringifyJson(value), "handler result");
}
