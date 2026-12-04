import type {
  DashboardText,
  DashboardTextBlock,
  DashboardTextListItem,
  DashboardTextPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ReactNode } from "react";
import { navigateTargetAllows } from "../../app/screen-access.ts";
import type { Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import {
  extensionSectionName,
  lastSegment,
  useAppFeatures,
  useExtensionSectionComponent,
  useNav,
  usePrimitives,
  useUserRoles,
} from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { LIST_BADGE_TONE } from "../primitives/data-table-cell.tsx";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { TONE_TEXT } from "../widgets/status-badge.tsx";
import { renderBoldMarkup } from "./bold-markup.tsx";
import {
  type DashboardFormats,
  PanelError,
  PanelShell,
  PanelSkeleton,
  panelPayload,
  type ScreenParams,
  useDashboardFormats,
  useDashboardQuery,
  useReportPanelLoaded,
} from "./dashboard-shared.tsx";
import { isDashboardI18nText, resolveDashboardText } from "./dashboard-text.ts";

const LIST_ITEM_TONES = ["positive", "warn", "negative", "neutral", "info", "violet"] as const;

function isTextListItem(value: unknown): value is DashboardTextListItem {
  if (isDashboardText(value)) return true;
  if (!isRecord(value) || !isDashboardText(value["text"])) return false;
  const { icon, tone } = value;
  return (
    (icon === undefined || isOneOf(NAV_ICON_KEYS, icon)) &&
    (tone === undefined || isOneOf(LIST_ITEM_TONES, tone))
  );
}

function listItemParts(item: DashboardTextListItem): {
  readonly text: DashboardText;
  readonly icon?: (typeof NAV_ICON_KEYS)[number];
  readonly tone?: (typeof LIST_ITEM_TONES)[number];
} {
  return typeof item === "string" || isDashboardI18nText(item) ? { text: item } : item;
}

function isDashboardText(value: unknown): value is DashboardText {
  return typeof value === "string" || isDashboardI18nText(value);
}

function isRoleList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((role) => typeof role === "string");
}

type ParagraphBlock = Extract<DashboardTextBlock, { readonly kind: "paragraph" }>;

type RawBlock = Readonly<Record<string, unknown>>;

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

// A query answers untyped JSON: one guard per block kind, so a malformed block is dropped
// instead of crashing the panel.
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

function readQueryBlocks(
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

function resolveBlockText(
  text: DashboardText,
  translate: Translate,
  formats: DashboardFormats,
): string {
  return typeof text === "string"
    ? translate(text)
    : (resolveDashboardText(text, translate, formats) ?? "");
}

const PARAGRAPH_CLASS_NAMES = {
  muted: "text-sm text-muted-foreground",
  strong: "text-sm font-medium text-foreground",
  lead: "font-heading text-sm leading-5 sm:text-[17px] sm:leading-relaxed text-foreground",
} as const satisfies Record<NonNullable<ParagraphBlock["emphasis"]>, string>;

function isLeadParagraph(block: DashboardTextBlock | undefined): boolean {
  return block?.kind === "paragraph" && block.emphasis === "lead";
}

function TextBlockView({
  block,
  translate,
  followsLead = false,
}: {
  readonly block: DashboardTextBlock;
  readonly translate: Translate;
  readonly followsLead?: boolean;
}): ReactNode {
  const formats = useDashboardFormats();
  const resolve = (text: DashboardText): string => resolveBlockText(text, translate, formats);
  switch (block.kind) {
    case "heading":
      return (
        <h3 data-block="heading" className="text-sm font-semibold text-foreground">
          {resolve(block.text)}
        </h3>
      );
    case "paragraph":
      return (
        <p data-block="paragraph" className={PARAGRAPH_CLASS_NAMES[block.emphasis ?? "muted"]}>
          {renderBoldMarkup(resolve(block.text))}
        </p>
      );
    case "list":
      return (
        <ul data-block="list" className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {withOccurrenceKeys(block.items, listItemKey).map(({ entry, key }) => {
            const { text, icon, tone } = listItemParts(entry);
            if (icon === undefined) return <li key={key}>{resolve(text)}</li>;
            return (
              <li key={key} className="flex list-none items-center gap-2 -ml-5">
                <span data-list-item-icon={icon} className="inline-flex shrink-0">
                  <Icon
                    name={icon}
                    className={cn(
                      "size-4",
                      tone === undefined
                        ? "text-muted-foreground"
                        : TONE_TEXT[LIST_BADGE_TONE[tone] ?? "muted"],
                    )}
                  />
                </span>
                <span>{resolve(text)}</span>
              </li>
            );
          })}
        </ul>
      );
    case "code":
      return (
        <pre data-block="code" className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
          <code>{block.code}</code>
        </pre>
      );
    case "hint":
      return (
        // Under a briefing sentence the hint is its dated "as of" line: 11.5px, 8px below the text.
        <p
          data-block="hint"
          className={cn("text-xs text-muted-foreground", followsLead && "-mt-1 text-[11.5px]")}
        >
          {resolve(block.text)}
        </p>
      );
    case "link":
      return <TextBlockLink block={block} resolve={resolve} />;
  }
}

function TextBlockLink({
  block,
  resolve,
}: {
  readonly block: Extract<DashboardTextBlock, { readonly kind: "link" }>;
  readonly resolve: (text: DashboardText) => string;
}): ReactNode {
  const { Link } = usePrimitives();
  const nav = useNav();
  const userRoles = useUserRoles();
  const appFeatures = useAppFeatures();
  if (block.roles !== undefined && !block.roles.some((role) => userRoles?.includes(role))) {
    return null;
  }
  const target = { screenId: lastSegment(block.screen) };
  if (!navigateTargetAllows({ screen: target.screenId }, appFeatures, userRoles)) return null;
  return (
    <Link
      href={nav.hrefFor(target)}
      onPress={() => nav.navigate(target)}
      testId={`dashboard-text-link-${target.screenId}`}
    >
      {resolve(block.text)}
    </Link>
  );
}

// Content-derived keys collide for identical entries; the occurrence count keeps them unique.
function withOccurrenceKeys<T>(
  entries: readonly T[],
  contentKey: (entry: T) => string,
): { readonly entry: T; readonly key: string }[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const content = contentKey(entry);
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    return { entry, key: `${content}#${occurrence}` };
  });
}

function textKey(text: DashboardText): string {
  return typeof text === "string" ? text : JSON.stringify(text);
}

function listItemKey(item: DashboardTextListItem): string {
  const { text, icon, tone } = listItemParts(item);
  return `${icon ?? ""}:${tone ?? ""}:${textKey(text)}`;
}

function textBlockKey(block: DashboardTextBlock): string {
  switch (block.kind) {
    case "list":
      return `list:${block.items.map(listItemKey).join("|")}`;
    case "code":
      return `code:${block.code}`;
    default:
      return `${block.kind}:${textKey(block.text)}`;
  }
}

function startsWithLead(blocks: readonly DashboardTextBlock[]): boolean {
  return isLeadParagraph(blocks[0]);
}

function TextPanelFrame({
  panel,
  label,
  screenId,
  screenParams,
  accented = false,
  children,
}: {
  readonly accented?: boolean;
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly children: ReactNode;
}): ReactNode {
  const testId = `dashboard-panel-${panel.id}`;
  const Icon = useExtensionSectionComponent(
    panel.icon !== undefined ? extensionSectionName(panel.icon) : undefined,
  );
  const content =
    Icon === undefined ? (
      children
    ) : (
      <div className="flex items-start gap-3">
        <span data-testid={`${testId}-icon`} className="flex shrink-0 items-center pt-0.5">
          <Icon
            entityName={screenId}
            entityId={null}
            screenId={screenId}
            filterParams={screenParams.filterParams}
          />
        </span>
        <div className="min-w-0 grow">{children}</div>
      </div>
    );
  if (label !== undefined) {
    return (
      <PanelShell testId={testId} title={label}>
        {content}
      </PanelShell>
    );
  }
  return (
    <section
      data-testid={testId}
      className={cn(
        "h-full rounded-lg border border-border bg-card p-4 text-card-foreground max-sm:px-3 max-sm:py-2.5",
        accented && "border-l-[3px] border-l-primary",
      )}
    >
      {content}
    </section>
  );
}

function TextBlockList({
  blocks,
  translate,
}: {
  readonly blocks: readonly DashboardTextBlock[];
  readonly translate: Translate;
}): ReactNode {
  return (
    <div className="flex flex-col gap-3">
      {withOccurrenceKeys(blocks, textBlockKey).map(({ entry, key }, index) => (
        <TextBlockView
          key={key}
          block={entry}
          translate={translate}
          followsLead={isLeadParagraph(blocks[index - 1])}
        />
      ))}
    </div>
  );
}

type TextPanelBodyProps = {
  readonly panel: DashboardTextPanel;
  readonly label: string | undefined;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
};

export function TextPanelBody(props: TextPanelBodyProps): ReactNode {
  const { panel, label, translate, screenId, screenParams } = props;
  const narrow = useIsBelowSmViewport();
  const staticBlocks = (narrow ? panel.narrowBlocks : undefined) ?? panel.blocks ?? [];
  if (panel.query === undefined) {
    return (
      <TextPanelFrame
        panel={panel}
        label={label}
        screenId={screenId}
        screenParams={screenParams}
        accented={startsWithLead(staticBlocks)}
      >
        <TextBlockList blocks={staticBlocks} translate={translate} />
      </TextPanelFrame>
    );
  }
  return <QueryTextPanelBody {...props} query={panel.query} />;
}

// Not QueryPanel: that shell shows a skeleton/error/empty state instead of content, but the
// static blocks are the fallback here and must stay visible while the query loads, fails or is empty.
function QueryTextPanelBody({
  panel,
  query,
  label,
  screenId,
  screenParams,
  translate,
}: TextPanelBodyProps & { readonly query: string }): ReactNode {
  const { data, error, loading, refetch } = useDashboardQuery<unknown>(
    query,
    panelPayload(panel, screenParams),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  useReportPanelLoaded(data, loading);
  const narrow = useIsBelowSmViewport();
  const queriedNarrow = narrow ? readQueryBlocks(data, "narrowBlocks") : [];
  const queriedWide = readQueryBlocks(data, "blocks");
  const queried = queriedNarrow.length > 0 ? queriedNarrow : queriedWide;
  const staticBlocks = (narrow ? panel.narrowBlocks : undefined) ?? panel.blocks ?? [];
  const blocks = queried.length > 0 ? queried : staticBlocks;
  let body: ReactNode;
  if (blocks.length > 0) {
    body = <TextBlockList blocks={blocks} translate={translate} />;
  } else if (error !== null) {
    body = <PanelError label={label ?? ""} error={error} onRetry={() => void refetch()} />;
  } else if (loading && data === null) {
    body = <PanelSkeleton shape="rows" />;
  } else {
    body = null;
  }
  return (
    <TextPanelFrame
      panel={panel}
      label={label}
      screenId={screenId}
      screenParams={screenParams}
      accented={startsWithLead(blocks)}
    >
      {body}
    </TextPanelFrame>
  );
}
