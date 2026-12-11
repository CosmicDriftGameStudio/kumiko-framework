import { type ReactNode, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ErrorNotice } from "../app/error-reference.tsx";
import type { RenderEditAction } from "../components/render-edit.tsx";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import type { EditFieldViewModel, Translate } from "../headless/index.ts";
import { type ButtonProps, PrimitivesProvider, usePrimitives } from "../primitives.tsx";
import { NativeButton } from "./button.tsx";
import { RuledRows } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { fieldValueText, ValueRow } from "./projection-detail-parts.tsx";
import { detailStyles } from "./row-detail.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const cardStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    title: {
      paddingHorizontal: 16,
      paddingTop: 16,
      fontSize: 18,
      lineHeight: 24,
      fontWeight: "700",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    description: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
      fontSize: 15,
      color: colors.mutedForeground,
      ...font,
    },
    actions: { padding: 16, gap: 8 },
    content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 12 },
    bare: { marginHorizontal: 16, marginTop: 20 },
    mainActions: { marginHorizontal: 16, marginTop: 16, gap: 8 },
    mainActionStack: { gap: 8 },
    mainActionRow: { flexDirection: "row", gap: 10 },
    mainActionCell: { flex: 1 },
  });
});

function FullWidthButton(props: ButtonProps): ReactNode {
  return <NativeButton {...props} width="full" />;
}

// typeToConfirm needs a text field in the dialog, which the native confirm cannot offer.
function CardActions({ actions }: { readonly actions: readonly RenderEditAction[] }): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const { Banner, Dialog } = usePrimitives();
  const [error, setError] = useState<ErrorNotice | null>(null);
  const offered = actions.filter((action) => action.typeToConfirm === undefined);
  if (actions.length === 0) return null;
  return (
    <View style={styles.actions}>
      {offered.length < actions.length ? <ReportGap name="RowAction typeToConfirm" /> : null}
      {error === null ? null : (
        <Banner variant="error" testId="render-edit-action-error">
          {error.message}
        </Banner>
      )}
      {offered.map((action) => (
        <RenderEditActionButton
          key={action.id}
          action={action}
          Button={FullWidthButton}
          Dialog={Dialog}
          onError={setError}
        />
      ))}
    </View>
  );
}

/** A page's main actions as buttons under its header: two share a row. */
export function MainActions({
  actions,
}: {
  readonly actions: readonly RenderEditAction[];
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const { Banner, Dialog } = usePrimitives();
  const [error, setError] = useState<ErrorNotice | null>(null);
  if (actions.length === 0) return null;
  return (
    <View style={styles.mainActions} testID="projection-detail-main-actions">
      {error === null ? null : (
        <Banner variant="error" testId="render-edit-action-error">
          {error.message}
        </Banner>
      )}
      <View style={actions.length === 2 ? styles.mainActionRow : styles.mainActionStack}>
        {actions.map((action) => (
          <View key={action.id} style={actions.length === 2 ? styles.mainActionCell : undefined}>
            <RenderEditActionButton
              action={action}
              Button={FullWidthButton}
              Dialog={Dialog}
              onError={setError}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

/** A section with its own title and explanation drawn as one card: heading, text, then the section's content and actions. */
export function DetailSectionCard({
  title,
  description,
  actions,
  testId,
  children,
}: {
  readonly title: string;
  readonly description?: string | undefined;
  readonly actions?: readonly RenderEditAction[] | undefined;
  readonly testId: string;
  readonly children?: ReactNode;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const styles = useThemedStyles(cardStyles);
  return (
    <View style={base.group} testID={testId}>
      <Text role="heading" style={styles.title}>
        {title}
      </Text>
      {description === undefined || description === "" ? null : (
        <Text style={styles.description} testID="projection-detail-section-description">
          {description}
        </Text>
      )}
      {children}
      {actions === undefined ? null : <CardActions actions={actions} />}
    </View>
  );
}

/** An extension section that asks for no card: its content only, inset like the cards. */
export function BareSection({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(cardStyles);
  return <View style={styles.bare}>{children}</View>;
}

/** The inset of a card's content that is no row. */
export function CardContent({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const primitives = usePrimitives();
  const cardPrimitives = useMemo(() => ({ ...primitives, Button: FullWidthButton }), [primitives]);
  return (
    <PrimitivesProvider value={cardPrimitives}>
      <View style={styles.content}>{children}</View>
    </PrimitivesProvider>
  );
}

/** The visible value rows of a fields section inside its card. */
export function CardFieldRows({
  fields,
  locale,
  translate,
}: {
  readonly fields: readonly EditFieldViewModel[];
  readonly locale: string;
  readonly translate: Translate;
}): ReactNode {
  const visible = fields.filter((field) => field.visible);
  if (visible.length === 0) return null;
  return (
    <RuledRows>
      {visible.map((field) => (
        <ValueRow
          key={field.field}
          testId={`projection-detail-field-${field.field}`}
          label={field.label}
          value={fieldValueText(field, locale, translate)}
        />
      ))}
    </RuledRows>
  );
}
