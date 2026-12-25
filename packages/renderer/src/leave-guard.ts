import { useEffect, useRef } from "react";

// Platform-neutral on purpose (no DOM): forms register whether they hold
// unsaved input, navigation entry points ask before leaving. Module-level
// because the web nav (history/popstate) lives outside the React tree.
type UnsavedInputSource = () => boolean;
/** Already translated texts that replace the default "discard changes" question. */
type LeaveQuestion = {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly cancel: string;
};
type LeaveConfirmer = (decision: {
  readonly proceed: () => void;
  readonly cancel: () => void;
  readonly question?: LeaveQuestion | undefined;
}) => void;

type SourceOptions = {
  /** The form stays mounted across the tabs of its record, so a tab switch loses none of its input. */
  readonly outlivesTabSwitch?: boolean;
  /** Drops what the form keeps outside itself, once the user chose to discard the input. */
  readonly onDiscard?: () => void;
  /** Web only: the native leave dialog keeps its own text. */
  readonly question?: LeaveQuestion | undefined;
};

const sources = new Map<UnsavedInputSource, SourceOptions>();
let confirmer: LeaveConfirmer | undefined;
// While a confirmed (or unguarded) leave runs, navigation calls nested inside it must not ask a second time.
let runningLeaveDepth = 0;

export function registerUnsavedInputSource(
  source: UnsavedInputSource,
  options: SourceOptions = {},
): () => void {
  sources.set(source, options);
  return () => {
    sources.delete(source);
  };
}

export function hasUnsavedInput(): boolean {
  for (const source of sources.keys()) if (source()) return true;
  return false;
}

function tabSwitchLosesInput(): boolean {
  for (const [source, { outlivesTabSwitch }] of sources)
    if (outlivesTabSwitch !== true && source()) return true;
  return false;
}

// A source without its own question holds ordinary input, whose loss the default text has to name.
function questionForDirtySources(): LeaveQuestion | undefined {
  const questions = [...sources].filter(([source]) => source()).map(([, { question }]) => question);
  return questions.includes(undefined) ? undefined : questions[0];
}

export function setLeaveConfirmer(next: LeaveConfirmer): () => void {
  confirmer = next;
  return () => {
    if (confirmer === next) confirmer = undefined;
  };
}

/** Runs `proceed` right away when nothing is dirty (or no dialog host is
 *  mounted); otherwise asks the user first. */
export function requestLeave(proceed: () => void, cancel: () => void = () => {}): void {
  if (runningLeaveDepth > 0 || confirmer === undefined || !hasUnsavedInput()) {
    runLeave(proceed);
    // skip: nothing to lose, no question needed
    return;
  }
  const discardAndProceed = (): void => {
    for (const [source, { onDiscard }] of sources) if (source()) onDiscard?.();
    runLeave(proceed);
  };
  confirmer({ proceed: discardAndProceed, cancel, question: questionForDirtySources() });
}

/** `requestLeave` for a switch between the tabs of one record: input in a form below the tabs stays. */
export function requestTabSwitch(proceed: () => void): void {
  if (tabSwitchLosesInput()) requestLeave(proceed);
  else runLeave(proceed);
}

/** For a leave whose unsaved input is carried along and restored on return: nothing is lost, so no question. */
export function leaveWithoutAsking(proceed: () => void): void {
  runLeave(proceed);
}

function runLeave(proceed: () => void): void {
  runningLeaveDepth += 1;
  try {
    proceed();
  } finally {
    runningLeaveDepth -= 1;
  }
}

/** `isDirty` is read lazily, at guard time, so a form can report "clean"
 *  synchronously after a successful save — before React re-renders. */
export function useUnsavedInputSource(isDirty: () => boolean, options: SourceOptions = {}): void {
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const outlivesTabSwitch = options.outlivesTabSwitch === true;
  const onDiscardRef = useRef(options.onDiscard);
  onDiscardRef.current = options.onDiscard;
  const questionRef = useRef(options.question);
  questionRef.current = options.question;
  useEffect(
    () =>
      registerUnsavedInputSource(() => isDirtyRef.current(), {
        outlivesTabSwitch,
        onDiscard: () => onDiscardRef.current?.(),
        get question() {
          return questionRef.current;
        },
      }),
    [outlivesTabSwitch],
  );
}
