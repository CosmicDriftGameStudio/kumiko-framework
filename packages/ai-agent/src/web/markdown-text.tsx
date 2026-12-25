import { hasDetailScreen, useAppFeatures, usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import {
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownLinkTarget,
  parseMarkdown,
  recordChipRow,
} from "../lib/markdown.ts";
import { useAgentClientTools } from "./client-tools.ts";

// Renders the parsed node tree directly into React elements — never an HTML
// string, never dangerouslySetInnerHTML (see lib/markdown.ts's header).
// "beside-controls" sits next to the approval controls: no links or headings,
// and set apart, so model text cannot pass as the card's own title or buttons.
export function MarkdownText({
  text,
  variant = "message",
}: {
  readonly text: string;
  readonly variant?: "message" | "beside-controls" | "card-title";
}): ReactNode {
  const besideControls = variant !== "message";
  const blocks = parseMarkdown(
    text,
    besideControls ? { allowLinks: false, allowHeadings: false } : {},
  );
  return (
    <div
      className={`flex flex-col gap-2 text-sm${variant === "beside-controls" ? " border-l-2 border-border pl-3" : ""}${variant === "card-title" ? " font-semibold" : ""}`}
    >
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
        <MarkdownBlockNode key={index} block={block} />
      ))}
    </div>
  );
}

function MarkdownBlockNode({ block }: { readonly block: MarkdownBlock }): ReactNode {
  switch (block.type) {
    case "paragraph": {
      const recordChips = recordChipRow(block.inline);
      if (recordChips) {
        return (
          <div className="flex flex-wrap gap-1.5" data-testid="ai-agent-record-chips">
            {recordChips.map((chip) => (
              <StatusBadge key={chip.key} tone="accent">
                <MarkdownLink label={chip.label} target={chip.target} />
              </StatusBadge>
            ))}
          </div>
        );
      }
      return (
        <p>
          {block.inline.map((node, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
            <MarkdownInlineNode key={index} node={node} />
          ))}
        </p>
      );
    }
    case "heading":
      return (
        <p className="font-semibold">
          {block.inline.map((node, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
            <MarkdownInlineNode key={index} node={node} />
          ))}
        </p>
      );
    case "bulletList":
      return (
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
            <li key={index}>
              {item.map((node, nodeIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
                <MarkdownInlineNode key={nodeIndex} node={node} />
              ))}
            </li>
          ))}
        </ul>
      );
    case "numberedList":
      return (
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
            <li key={index}>
              {item.map((node, nodeIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static parse of immutable text, never reordered/spliced
                <MarkdownInlineNode key={nodeIndex} node={node} />
              ))}
            </li>
          ))}
        </ol>
      );
    case "codeBlock":
      return (
        <pre className="overflow-x-auto rounded-md border bg-background p-2 font-mono text-xs text-foreground">
          {block.value}
        </pre>
      );
  }
}

function MarkdownInlineNode({ node }: { readonly node: MarkdownInline }): ReactNode {
  const { Text } = usePrimitives();
  switch (node.type) {
    case "text":
      return node.value;
    case "bold":
      return <strong>{node.value}</strong>;
    case "italic":
      return <em>{node.value}</em>;
    case "code":
      return <Text variant="code">{node.value}</Text>;
    case "lineBreak":
      return <br />;
    case "link":
      return <MarkdownLink label={node.label} target={node.target} />;
  }
}

const MARKDOWN_LINK_TEST_ID = "ai-agent-md-link";

function MarkdownLink({
  label,
  target,
}: {
  readonly label: string;
  readonly target: MarkdownLinkTarget;
}): ReactNode {
  const { Link } = usePrimitives();
  const features = useAppFeatures();
  const { navigate, recordHref } = useAgentClientTools();
  switch (target.kind) {
    case "record":
      return hasDetailScreen(features, target.entity) ? (
        <Link
          href={recordHref(target.entity, target.id)}
          onPress={() => navigate(target.entity, target.id)}
          testId={MARKDOWN_LINK_TEST_ID}
        >
          {label}
        </Link>
      ) : (
        label
      );
    case "relative":
      return (
        <Link href={target.href} testId={MARKDOWN_LINK_TEST_ID}>
          {label}
        </Link>
      );
    case "external":
      return (
        <>
          <Link
            href={target.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            testId={MARKDOWN_LINK_TEST_ID}
          >
            {label}
          </Link>
          {label === target.href || label === target.host ? null : (
            <span className="text-muted-foreground"> ({target.host})</span>
          )}
        </>
      );
  }
}
