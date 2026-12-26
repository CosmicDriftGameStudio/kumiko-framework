import {
  type ApiExampleFile,
  ApiExampleFileSchema,
  type WebhookExampleFile,
  WebhookExampleFileSchema,
} from "@cosmicdrift/kumiko-types/api-example";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

export const EXAMPLE_TIMESTAMP = "2026-01-15T09:30:00.000Z";
export const EXAMPLE_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
export const EXAMPLE_CURSOR = "CURSOR";
export const EXAMPLE_TOKEN = "kpat_EXAMPLE";
export const EXAMPLE_SECRET = "REDACTED";
export const EXAMPLE_JWT = "eyJEXAMPLE.EXAMPLE.EXAMPLE";
export const EXAMPLE_BASE_URL = "https://api.example.com";

export type NormalizeExampleOptions = {
  /** Numbered first, so a record keeps its number across the files of one test. */
  readonly knownIds?: readonly string[];
  /** Public address that replaces the address of the machine the recording ran on. */
  readonly baseUrl?: string;
  /** ISO instants the test chose itself; they stay as they are, the same in every file. */
  readonly fixedInstants?: readonly string[];
};

// Recordings are committed and published, so credentials sent in a payload never reach the file.
// Only string values are replaced, so counters such as `tokenCount` stay readable.
const SECRET_KEY = /password|secret|mfa|token|apikey|api_key|authorization|credential/i;
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;
const PAT_TOKEN = /kpat_[A-Za-z0-9_-]+/g;

// Absolute URLs anywhere in a string, or a string that is a relative path.
const URL_IN_TEXT = /[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>]+|^\/\S*/gi;
const URL_PARTS = /^([a-z][a-z0-9+.-]*:\/\/)?([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i;
// A path segment after one of these is an address that works like a password.
const SECRET_PATH_MARKER =
  /^(ping|heartbeats?|hooks?|webhooks?|services|tokens?|keys?|secrets?|invite|reset|verify)$/i;
const PLAIN_WORDS = /^[a-z]+(?:[-_.][a-z]+)*$/;
const LOCAL_HOST = /^(?:(?:[a-z0-9-]+\.)*localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])(?::\d+)?$/i;
const WHOLE_UUID = new RegExp(`^${UUID.source}$`, "i");

const MINUTE = 60_000;
const MAX_GAP_MINUTES = 30 * 24 * 60;

function looksOpaque(segment: string): boolean {
  if (PLAIN_WORDS.test(segment)) return false;
  return segment.length >= 20 || (segment.length >= 8 && /\d/.test(segment));
}

// UUIDs stay: they are numbered afterwards, so no real one reaches the file.
function redactPath(path: string): string {
  let afterMarker = false;
  return path
    .split("/")
    .map((segment) => {
      const secret = segment !== "" && (afterMarker || looksOpaque(segment));
      afterMarker ||= SECRET_PATH_MARKER.test(segment);
      return secret && !WHOLE_UUID.test(segment) ? EXAMPLE_SECRET : segment;
    })
    .join("/");
}

function redactUrl(url: string, baseUrl: string): string {
  const [, scheme = "", authority = "", path = "", query, fragment] = URL_PARTS.exec(url) ?? [];
  const at = authority.lastIndexOf("@");
  const host = at === -1 ? authority : `${EXAMPLE_SECRET}${authority.slice(at)}`;
  const params = query
    ?.slice(1)
    .split("&")
    .map((param) => {
      const equals = param.indexOf("=");
      return equals === -1 ? EXAMPLE_SECRET : `${param.slice(0, equals)}=${EXAMPLE_SECRET}`;
    })
    .join("&");
  return [
    scheme !== "" && LOCAL_HOST.test(authority) ? baseUrl.replace(/\/+$/, "") : `${scheme}${host}`,
    redactPath(path),
    params === undefined ? "" : `?${params}`,
    fragment === undefined ? "" : `#${EXAMPLE_SECRET}`,
  ].join("");
}

function epochMs(isoInstant: string): number {
  return Temporal.Instant.from(isoInstant).epochMilliseconds;
}

/** Maps the instants of one recording onto a fixed clock that keeps their order and rough
 *  distance. Gaps under a minute are run-to-run jitter and collapse; long gaps are capped,
 *  because the distance between "now" and a fixed future date changes every day. */
function exampleClock(
  recorded: unknown,
  fixedInstants: readonly string[],
): ReadonlyMap<number, string> {
  const found = JSON.stringify(recorded).match(ISO_TIMESTAMP) ?? [];
  const fixed = new Map(fixedInstants.map((text) => [epochMs(text), text]));
  const instants = [...new Set(found.map((text) => epochMs(text)))]
    .filter((instant) => !fixed.has(instant))
    .sort((a, b) => a - b);
  const clock = new Map<number, string>(fixed);
  let example = epochMs(EXAMPLE_TIMESTAMP);
  let previous: number | undefined;
  for (const instant of instants) {
    const gap = previous === undefined ? 0 : instant - previous;
    if (gap >= MINUTE) example += Math.min(Math.round(gap / MINUTE), MAX_GAP_MINUTES) * MINUTE;
    const moved = Temporal.Instant.fromEpochMilliseconds(example);
    clock.set(instant, moved.toString({ fractionalSecondDigits: 3 }));
    previous = instant;
  }
  return clock;
}

function placeholderUuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A test changes a record within milliseconds, so the clock gives every version the same
 *  instant. One minute per version keeps `modifiedAt` moving with `version`. */
function withModifiedAtOfVersion(row: Record<string, unknown>): Record<string, unknown> {
  const { version, insertedAt, modifiedAt } = row;
  if (typeof version !== "number" || version < 2) return row;
  if (typeof insertedAt !== "string" || modifiedAt !== insertedAt) return row;
  const moved = epochMs(insertedAt) + (version - 1) * MINUTE;
  return {
    ...row,
    modifiedAt: Temporal.Instant.fromEpochMilliseconds(moved).toString({
      fractionalSecondDigits: 3,
    }),
  };
}

/** Messages of one test are posted within milliseconds and would all show the same instant.
 *  One minute apart keeps the order readable that the list promises. */
function withPostedAtApart(recorded: readonly unknown[], walked: readonly unknown[]): unknown[] {
  const postedAt = (row: unknown) =>
    isRecord(row) && typeof row["postedAt"] === "string" ? row["postedAt"] : undefined;
  const shown = walked.map(postedAt);
  const first = shown[0];
  if (first === undefined || walked.length < 2 || shown.some((at) => at !== first)) {
    return [...walked];
  }
  const instants = recorded.map((row) => epochMs(postedAt(row) ?? EXAMPLE_TIMESTAMP));
  const order = [...new Set(instants)].sort((a, b) => a - b);
  return walked.map((row, index) => {
    const moved = epochMs(first) + order.indexOf(instants[index] ?? 0) * MINUTE;
    return isRecord(row)
      ? {
          ...row,
          postedAt: Temporal.Instant.fromEpochMilliseconds(moved).toString({
            fractionalSecondDigits: 3,
          }),
        }
      : row;
  });
}

/** One walker per recording: UUIDs and instants are numbered across everything it walks. */
function createExampleWalker(
  recorded: unknown,
  { knownIds = [], baseUrl = EXAMPLE_BASE_URL, fixedInstants = [] }: NormalizeExampleOptions,
): (value: unknown) => unknown {
  const clock = exampleClock(recorded, fixedInstants);
  const uuids = new Map(
    [...new Set(knownIds.map((id) => id.toLowerCase()))].map((id, index) => [
      id,
      placeholderUuid(index + 1),
    ]),
  );
  const normalizeString = (text: string): string =>
    text
      .replace(JWT, EXAMPLE_JWT)
      .replace(PAT_TOKEN, EXAMPLE_TOKEN)
      .replace(URL_IN_TEXT, (found) => redactUrl(found, baseUrl))
      .replace(UUID, (found) => {
        const key = found.toLowerCase();
        const known = uuids.get(key);
        if (known !== undefined) return known;
        const created = placeholderUuid(uuids.size + 1);
        uuids.set(key, created);
        return created;
      })
      .replace(ISO_TIMESTAMP, (found) => clock.get(epochMs(found)) ?? EXAMPLE_TIMESTAMP);

  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return normalizeString(value);
    if (Array.isArray(value)) return withPostedAtApart(value, value.map(walk));
    if (!isRecord(value)) return value;
    return withModifiedAtOfVersion(
      Object.fromEntries(
        Object.entries(value).map(([key, entry]): [string, unknown] => {
          if (SECRET_KEY.test(key) && typeof entry === "string") return [key, EXAMPLE_SECRET];
          if (key === "requestId") return [key, EXAMPLE_REQUEST_ID];
          // Epoch numbers and the like; ISO strings go through the clock.
          if (key === "timestamp" && typeof entry !== "string") return [key, EXAMPLE_TIMESTAMP];
          if (key === "nextCursor" && entry !== null && entry !== undefined) {
            return [key, EXAMPLE_CURSOR];
          }
          return [key, walk(entry)];
        }),
      ),
    );
  };
  return walk;
}

/** Makes a recording stable across runs: the same input shape always yields the same file. */
export function normalizeApiExample(
  example: ApiExampleFile,
  options: NormalizeExampleOptions = {},
): ApiExampleFile {
  // Numbered by first occurrence, request before response; the same UUID keeps its number.
  const walk = createExampleWalker(example, options);
  const request = walk(example.request);
  const response = walk(example.response);
  return ApiExampleFileSchema.parse({ request, response });
}

export function normalizeWebhookExample(
  example: WebhookExampleFile,
  options: NormalizeExampleOptions = {},
): WebhookExampleFile {
  const walk = createExampleWalker(example.payload, options);
  return WebhookExampleFileSchema.parse({ ...example, payload: walk(example.payload) });
}
