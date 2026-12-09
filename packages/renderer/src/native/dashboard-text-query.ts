import type {
  DashboardTextBlock,
  DashboardTextListItem,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { LIST_BADGE_TONES } from "@cosmicdrift/kumiko-types/screen";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { isDashboardI18nText } from "../app/dashboard-text.ts";
import { isRecord } from "../headless/is-record.ts";

// A query answers untyped JSON: one guard per block kind, so a malformed block is dropped
// instead of crashing the panel. Same rules as the web panel, which keeps its guards in the DOM-bound file.

type RawBlock = Readonly<Record<string, unknown>>;

function isDashboardText(
  value: unknown,
): value is Extract<DashboardTextBlock, { kind: "heading" }>["text"] {
  return typeof value === "string" || isDashboardI18nText(value);
}

function isRoleList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((role) => typeof role === "string");
}

function isTextListItem(value: unknown): value is DashboardTextListItem {
  if (isDashboardText(value)) return true;
  if (!isRecord(value) || !isDashboardText(value["text"])) return false;
  const { icon, tone } = value;
  return (
    (icon === undefined || isOneOf(NAV_ICON_KEYS, icon)) &&
    (tone === undefined || isOneOf(LIST_BADGE_TONES, tone))
  );
}

function readParagraphBlock(raw: RawBlock): DashboardTextBlock | undefined {
  const { text, emphasis } = raw;
  if (!isDashboardText(text)) return undefined;
  return {
    kind: "paragraph",
    text,
    ...((emphasis === "muted" || emphasis === "strong" || emphasis === "lead") && { emphasis }),
  };
}

function readLinkBlock(raw: RawBlock): DashboardTextBlock | undefined {
  const { text, screen, roles } = raw;
  if (!isDashboardText(text) || typeof screen !== "string" || screen === "") return undefined;
  return { kind: "link", text, screen, ...(isRoleList(roles) && { roles }) };
}

const QUERY_BLOCK_READERS: Readonly<
  Record<DashboardTextBlock["kind"], (raw: RawBlock) => DashboardTextBlock | undefined>
> = {
  heading: ({ text }) => (isDashboardText(text) ? { kind: "heading", text } : undefined),
  hint: ({ text }) => (isDashboardText(text) ? { kind: "hint", text } : undefined),
  paragraph: readParagraphBlock,
  list: ({ items }) =>
    Array.isArray(items) && items.every(isTextListItem) ? { kind: "list", items } : undefined,
  code: ({ code }) => (typeof code === "string" ? { kind: "code", code } : undefined),
  link: readLinkBlock,
};

function isBlockKind(value: unknown): value is DashboardTextBlock["kind"] {
  return typeof value === "string" && Object.hasOwn(QUERY_BLOCK_READERS, value);
}

function readQueryBlock(raw: unknown): DashboardTextBlock | undefined {
  if (!isRecord(raw) || !isBlockKind(raw["kind"])) return undefined;
  return QUERY_BLOCK_READERS[raw["kind"]](raw);
}

/** The valid blocks a text-panel query answered under `key`; malformed ones are dropped. */
export function readQueryBlocks(
  data: unknown,
  key: "blocks" | "narrowBlocks",
): readonly DashboardTextBlock[] {
  const blocks = isRecord(data) ? data[key] : undefined;
  if (!Array.isArray(blocks)) return [];
  return blocks.flatMap((raw) => {
    const block = readQueryBlock(raw);
    return block === undefined ? [] : [block];
  });
}
