import {
  type ComponentProps,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { Platform, StyleSheet, View } from "react-native";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import { FooterStartGroup } from "../components/render-edit-header-actions.tsx";
import type { ButtonProps } from "../primitives.tsx";
import { fieldCardShape } from "./field-box-styles.ts";
import { ActionRowLookContext } from "./field-context.ts";
import { flattenChildren, RowRule } from "./layout-helpers.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

export type FormActionRow = {
  readonly key: string;
  readonly node: ReactElement;
};

const FOOTER_HINT_TEST_ID = "render-edit-footer-hint";

type ActionNodeProps = {
  readonly children?: ButtonProps["children"] | ReactNode;
  readonly testId?: string;
  readonly variant?: ButtonProps["variant"];
};

const isActionButton = (
  node: ReactElement,
): node is ReactElement<ComponentProps<typeof RenderEditActionButton>> =>
  node.type === RenderEditActionButton;

/** The action nodes of a form as rows; undefined as soon as one node is no button, so the form keeps its footer. */
function rowNodesOf(actions: ReactNode): readonly ReactElement<ActionNodeProps>[] | undefined {
  const rows: ReactElement<ActionNodeProps>[] = [];
  for (const node of flattenChildren(actions)) {
    if (!isValidElement<ActionNodeProps>(node)) return undefined;
    if (node.type === FooterStartGroup) {
      const inner = rowNodesOf(node.props.children);
      if (inner === undefined) return undefined;
      rows.push(...inner);
      continue;
    }
    // The hint is a sentence beside the buttons of a wide footer; a phone hides it too.
    if (node.props.testId === FOOTER_HINT_TEST_ID) continue;
    if (isActionButton(node)) {
      // A row has room for the label, however many actions the form folds to icons elsewhere.
      // A row is text already; the outlined look would take a destructive one its colour.
      rows.push(cloneElement(node, { iconOnly: false, hideIcon: false, outlinedDanger: false }));
      continue;
    }
    if (typeof node.props.children !== "string") {
      return undefined;
    }
    rows.push(node);
  }
  return rows;
}

function isDestructive(node: ReactElement<ActionNodeProps>): boolean {
  if (isActionButton(node)) return node.props.action.style === "danger";
  const { variant } = node.props;
  return variant === "danger" || variant === "danger-ghost";
}

/** The rows of a form's text buttons and action buttons; undefined as soon as one node is anything else, so it stays in the footer. */
export function formActionRowsOf(actions: ReactNode): readonly FormActionRow[] | undefined {
  const found = rowNodesOf(actions);
  // Android puts what destroys something last.
  const nodes =
    Platform.OS === "android"
      ? // Copy and sort: Hermes has no toSorted.
        found && [...found].sort((a, b) => Number(isDestructive(a)) - Number(isDestructive(b)))
      : found;
  return nodes?.map((node, index) => ({ key: node.key ?? String(index), node }));
}

const rowStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    card: {
      marginTop: 16,
      backgroundColor: colors.card,
      ...fieldCardShape(colors),
      overflow: "hidden",
    },
  }),
);

/** Side actions as a grouped card at the end of the form, like "Delete Contact" in the system apps. */
export function FormActionRows({ rows }: { readonly rows: readonly FormActionRow[] }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  if (rows.length === 0) return null;
  return (
    <View testID="form-action-rows" style={styles.card}>
      <ActionRowLookContext value>
        {rows.map((row, index) => (
          <View key={row.key}>
            {row.node}
            {index > 0 ? <RowRule /> : null}
          </View>
        ))}
      </ActionRowLookContext>
    </View>
  );
}
