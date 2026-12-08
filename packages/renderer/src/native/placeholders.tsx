import {
  Children,
  type ComponentType,
  createContext,
  createElement,
  isValidElement,
  type ReactNode,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ExtensionSectionProps } from "../app/extension-sections.tsx";
import { useTranslation } from "../i18n.tsx";
import type { GapCollector } from "./gaps.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const GapCollectorContext = createContext<GapCollector | undefined>(undefined);

export function GapCollectorProvider({
  collector,
  children,
}: {
  readonly collector: GapCollector;
  readonly children: ReactNode;
}): ReactNode {
  return <GapCollectorContext value={collector}>{children}</GapCollectorContext>;
}

export function useReportGap(name: string): void {
  const collector = useContext(GapCollectorContext);
  useEffect(() => {
    collector?.report(name);
  }, [collector, name]);
}

/** Renders nothing; reports a prop the native binding cannot show, only while it is mounted. */
export function ReportGap({ name }: { readonly name: string }): ReactNode {
  useReportGap(name);
  return null;
}

export function useGapNames(collector: GapCollector): readonly string[] {
  return useSyncExternalStore(collector.subscribe, collector.names);
}

const placeholderStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    frame: {
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      marginVertical: 4,
      marginHorizontal: 12,
      padding: 6,
      gap: 4,
    },
    label: {
      fontSize: 11,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    text: { fontSize: 14, color: colors.foreground, ...fontFamilyStyle(colors.fontFamily) },
  }),
);

function isRenderable(value: unknown): value is ReactNode {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return true;
  }
  if (Array.isArray(value)) return value.every(isRenderable);
  return isValidElement(value);
}

function childrenOf(props: unknown): ReactNode {
  if (typeof props !== "object" || props === null || !("children" in props)) return null;
  return isRenderable(props.children) ? props.children : null;
}

function PlaceholderFrame({
  name,
  children,
}: {
  readonly name: string;
  readonly children?: ReactNode;
}): ReactNode {
  useReportGap(name);
  const styles = useThemedStyles(placeholderStyles);
  return (
    <View testID={`placeholder-${name}`} style={styles.frame}>
      <Text style={styles.label}>{`Noch nicht nativ: ${name}`}</Text>
      {Children.map(children, (child) =>
        typeof child === "string" || typeof child === "number" ? (
          <Text style={styles.text}>{child}</Text>
        ) : (
          child
        ),
      )}
    </View>
  );
}

/** A visible stand-in for a primitive that has no native implementation yet. Children still render. */
export function createPlaceholder<TProps>(name: string): ComponentType<TProps> {
  const placeholder = (props: TProps): ReactNode =>
    createElement(PlaceholderFrame, { name }, childrenOf(props));
  placeholder.displayName = `NativePlaceholder(${name})`;
  return placeholder;
}

const customPlaceholderStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    box: { padding: 24, gap: 6 },
    title: {
      fontSize: 16,
      fontWeight: "600",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    id: { fontSize: 12, color: colors.mutedForeground, ...fontFamilyStyle(colors.fontFamily) },
  }),
);

function CustomScreenPlaceholderFrame({ screenId }: { readonly screenId: string }): ReactNode {
  useReportGap(`custom:${screenId}`);
  const styles = useThemedStyles(customPlaceholderStyles);
  return (
    <View testID={`placeholder-custom-${screenId}`} style={styles.box}>
      <Text style={styles.title}>Diese Maske gibt es in der App noch nicht.</Text>
      <Text style={styles.id}>{screenId}</Text>
    </View>
  );
}

/** Stand-in for a hand-built (`custom`) screen the app has not implemented natively. */
export function createCustomScreenPlaceholder(screenId: string): ComponentType {
  const placeholder = (): ReactNode => createElement(CustomScreenPlaceholderFrame, { screenId });
  placeholder.displayName = `NativeCustomScreenPlaceholder(${screenId})`;
  return placeholder;
}

const hintStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    footnote: {
      fontSize: 13,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

function SectionHint({ hint }: { readonly hint: string }): ReactNode {
  const styles = useThemedStyles(hintStyles);
  const t = useTranslation();
  return <Text style={styles.footnote}>{t(hint)}</Text>;
}

/** An app-owned extension section without a native component: a declared hint becomes a footnote, else it reports the gap and hides its whole frame. */
export function WebOnlySection({ hint, reportEmpty }: ExtensionSectionProps): ReactNode {
  if (hint !== undefined) return <SectionHint hint={hint} />;
  return <HiddenSectionGap reportEmpty={reportEmpty} />;
}

function HiddenSectionGap({ reportEmpty }: Pick<ExtensionSectionProps, "reportEmpty">): ReactNode {
  useReportGap("Extension section");
  useEffect(() => {
    reportEmpty?.(true);
  }, [reportEmpty]);
  return null;
}
