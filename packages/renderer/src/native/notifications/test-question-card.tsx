import type { TestAnswer } from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useTranslation } from "../../index.ts";
import { fontFamilyStyle, mainButtonColors, type NativeTheme } from "../palette.ts";
import { mixHex } from "../surface-container.ts";
import { ControlSymbol } from "../system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "../theme.tsx";
import { accentGradientOf } from "./accent-gradient.ts";
import { ANSWERS } from "./model.ts";

const BELL_SIZE = 62;
const WAVES_SIZE = 190;
const TILE_SYMBOL_SIZE = 28;
const OUTCOME_SYMBOL_SIZE = 46;
// From this system text size on, three tiles side by side would break words apart.
const STACKED_TILES_FONT_SCALE = 1.3;
const TITLE_MAX_FONT_SCALE = 1.4;
const RING_MS = 3200;
// A few rings catch the eye; an endless loop would nag and keep the screen busy.
const RING_COUNT = 4;
const WAVE_DELAYS_MS = [0, 500, 1000] as const;

const ANSWER_SYMBOLS = {
  rang: "bell-fill",
  silent: "bell-off-fill",
  nothing: "x-circle-fill",
} as const satisfies Readonly<Record<TestAnswer, string>>;

// Livelier than the status text colours: these fill large symbols, they never carry text.
const ANSWER_TINTS = {
  light: { rang: "#22a447", silent: "#ee8a00", nothing: "#e5372b" },
  dark: { rang: "#4cd471", silent: "#ffb340", nothing: "#ff6961" },
} as const satisfies Readonly<Record<string, Readonly<Record<TestAnswer, string>>>>;

const cardStyles = createThemedStyles((colors: NativeTheme) => {
  const { fill, label } = mainButtonColors(colors);
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  return StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginTop: 20,
      padding: 14,
      borderRadius: 26,
      overflow: "hidden",
      backgroundColor: fill,
      backgroundImage: accentGradientOf(fill, label),
    },
    head: { flexDirection: "row", alignItems: "center", minHeight: 112, paddingLeft: 4 },
    texts: { flex: 1, gap: 6 },
    lead: { fontSize: 14, fontWeight: "500", color: label, ...font },
    title: {
      fontSize: 30,
      lineHeight: 34,
      fontWeight: "700",
      letterSpacing: -0.6,
      color: label,
      ...headingFont,
    },
    bellBox: { width: 116, alignItems: "center", justifyContent: "center" },
    waves: {
      position: "absolute",
      width: WAVES_SIZE,
      height: WAVES_SIZE,
    },
    wave: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      borderRadius: WAVES_SIZE / 2,
      borderWidth: 2,
      borderColor: label,
    },
    waveAtRest: { opacity: 0.16, transform: [{ scale: 0.72 }] },
    bell: { transformOrigin: "50% 10%" },
    tiles: { flexDirection: "row", gap: 8, marginTop: 14 },
    tilesStacked: { flexDirection: "column" },
    tile: {
      flex: 1,
      minHeight: 88,
      paddingHorizontal: 3,
      paddingVertical: 12,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.card,
    },
    tileStacked: {
      flexGrow: 0,
      flexShrink: 0,
      flexBasis: "auto",
      minHeight: 56,
      flexDirection: "row",
      justifyContent: "flex-start",
      gap: 14,
      paddingHorizontal: 18,
    },
    tileLabelStacked: { flexShrink: 1, textAlign: "left" },
    pressed: { opacity: 0.8, transform: [{ scale: 0.96 }] },
    tileLabel: {
      fontSize: 15,
      fontWeight: "600",
      textAlign: "center",
      color: colors.foreground,
      ...font,
    },
    outcome: { minHeight: 206, alignItems: "center", justifyContent: "center", gap: 4 },
    outcomeTitle: {
      marginTop: 10,
      fontSize: 22,
      fontWeight: "700",
      textAlign: "center",
      color: label,
      ...headingFont,
    },
    outcomeLead: { fontSize: 16, textAlign: "center", color: label, ...font },
    actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10 },
    action: {
      marginTop: 14,
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 20,
      borderRadius: 14,
      backgroundColor: label,
    },
    actionLabel: { fontSize: 16, fontWeight: "600", color: fill, ...font },
    quietAction: {
      backgroundColor: mixHex(fill, label, 0.18) ?? fill,
    },
    quietActionLabel: { color: label },
  });
});

function useReducedMotion(): boolean {
  // Still until the system answered: a person who switched motion off never sees it start.
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduced(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

function useRepeatedProgress(running: boolean, delay: number): Animated.Value {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!running) {
      progress.setValue(0);
      return undefined;
    }
    const animation = Animated.sequence([
      Animated.delay(delay),
      Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: RING_MS,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
        { iterations: RING_COUNT },
      ),
    ]);
    animation.start();
    return () => animation.stop();
  }, [running, delay, progress]);
  return progress;
}

function Wave({
  running,
  delay,
}: {
  readonly running: boolean;
  readonly delay: number;
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const progress = useRepeatedProgress(running, delay);
  return (
    <Animated.View
      style={[
        styles.wave,
        {
          opacity: progress.interpolate({ inputRange: [0, 0.02, 1], outputRange: [0, 0.5, 0] }),
          transform: [
            { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) },
          ],
        },
      ]}
    />
  );
}

/** A bell that swings and sends out waves a few times; still when the person reduced motion. */
function RingingBell(): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const { label } = mainButtonColors(useNativeTheme());
  const running = !useReducedMotion();
  const swing = useRepeatedProgress(running, 0);
  return (
    <View
      style={styles.bellBox}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      <View style={styles.waves}>
        <View style={[styles.wave, styles.waveAtRest]} />
        {WAVE_DELAYS_MS.map((delay) => (
          <Wave key={delay} running={running} delay={delay} />
        ))}
      </View>
      <Animated.View
        style={[
          styles.bell,
          {
            transform: [
              {
                rotate: swing.interpolate({
                  inputRange: [0, 0.05, 0.1, 0.15, 0.2, 0.26, 0.32, 0.4, 1],
                  outputRange: [
                    "0deg",
                    "16deg",
                    "-14deg",
                    "11deg",
                    "-8deg",
                    "5deg",
                    "-2deg",
                    "0deg",
                    "0deg",
                  ],
                }),
              },
            ],
          },
        ]}
      >
        <ControlSymbol name="bell-fill" size={BELL_SIZE} color={label} />
      </Animated.View>
    </View>
  );
}

/** The open question after a test, three equal answers: none is the easy way out, a wrong "yes" would leave the person asleep. */
export function TestQuestionCard({
  variant,
  when,
  onAnswer,
}: {
  readonly variant: "alarm" | "notice";
  readonly when: string;
  readonly onAnswer: (answer: TestAnswer) => void;
}): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(cardStyles);
  const stacked = useWindowDimensions().fontScale >= STACKED_TILES_FONT_SCALE;
  const tints = ANSWER_TINTS[useNativeTheme().dark ? "dark" : "light"];
  return (
    <View testID="notification-test-question" style={styles.card}>
      <View style={styles.head}>
        <View style={styles.texts}>
          <Text style={styles.lead}>
            {t(`kumiko.native.notifications.question.home.${variant}.lead`, { when })}
          </Text>
          <Text role="heading" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_FONT_SCALE}>
            {t(`kumiko.native.notifications.question.home.${variant}.title`)}
          </Text>
        </View>
        {stacked ? null : <RingingBell />}
      </View>
      <View style={[styles.tiles, stacked && styles.tilesStacked]}>
        {ANSWERS.map((answer) => (
          <Pressable
            key={answer}
            role="button"
            testID={`notification-test-answer-${answer}`}
            onPress={() => onAnswer(answer)}
            style={({ pressed }) => [
              styles.tile,
              stacked && styles.tileStacked,
              pressed && styles.pressed,
            ]}
          >
            <ControlSymbol
              name={ANSWER_SYMBOLS[answer]}
              size={TILE_SYMBOL_SIZE}
              color={tints[answer]}
            />
            <Text style={[styles.tileLabel, stacked && styles.tileLabelStacked]}>
              {t(`kumiko.native.notifications.question.home.answer.${answer}`)}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** What the answer means, in the place of the question; without a sound or a message it leads to the help. */
export function TestOutcomeCard({
  answer,
  onHelp,
  onDismiss,
}: {
  readonly answer: TestAnswer;
  readonly onHelp: () => void;
  readonly onDismiss: () => void;
}): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(cardStyles);
  const { label } = mainButtonColors(useNativeTheme());
  const title =
    answer === "rang"
      ? t("kumiko.native.notifications.rang.title")
      : t(`kumiko.native.notifications.outcome.${answer}.title`);
  useEffect(() => AccessibilityInfo.announceForAccessibility(title), [title]);
  return (
    <View testID={`notification-test-outcome-${answer}`} style={styles.card}>
      <View style={styles.outcome}>
        <ControlSymbol
          name={answer === "rang" ? "check-circle-fill" : ANSWER_SYMBOLS[answer]}
          size={OUTCOME_SYMBOL_SIZE}
          color={label}
        />
        <Text style={styles.outcomeTitle}>{title}</Text>
        <Text style={styles.outcomeLead}>
          {answer === "rang"
            ? t("kumiko.native.notifications.rang.lead")
            : t(`kumiko.native.notifications.outcome.${answer}.lead`)}
        </Text>
        {answer === "rang" ? null : (
          <View style={styles.actions}>
            <Pressable
              role="button"
              testID="notification-test-outcome-help"
              onPress={onHelp}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <Text style={styles.actionLabel}>
                {t(`kumiko.native.notifications.outcome.${answer}.action`)}
              </Text>
            </Pressable>
            <Pressable
              role="button"
              testID="notification-test-outcome-dismiss"
              onPress={onDismiss}
              style={({ pressed }) => [
                styles.action,
                styles.quietAction,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.actionLabel, styles.quietActionLabel]}>
                {t("kumiko.native.notifications.outcome.later")}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}
