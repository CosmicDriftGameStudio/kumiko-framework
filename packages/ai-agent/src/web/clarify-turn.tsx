import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import { useCallback, useState } from "react";
import { stripDisplayControlChars } from "../label.ts";
import type { ClarifyChoice, ClarifyTurnPayload } from "../types.ts";
import { BOARD_PRIMARY_BUTTON_CLASS } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { clarifyInputView, uniqueClarifyChoices } from "./clarify-choices.ts";
import { MarkdownText } from "./markdown-text.tsx";
import { useTurnSendContext } from "./use-agent-context.ts";

function ClarifyQuestion({ payload }: { readonly payload: ClarifyTurnPayload }) {
  return <MarkdownText text={payload.question} variant="card-title" />;
}

function ClarifyPreviews({
  turnId,
  choices,
}: {
  readonly turnId: string;
  readonly choices: readonly ClarifyChoice[];
}) {
  const t = useTranslation();
  return (
    <>
      {choices.map(({ label, preview }, index) =>
        preview === undefined ? null : (
          <p
            key={label}
            data-testid={`ai-agent-clarify-preview-${turnId}-${index}`}
            className="m-0 flex w-full flex-col text-sm"
          >
            <span className="text-[13px] text-muted-foreground">
              {t("ai-agent:ui.clarifyPreviewLead", { label })}
            </span>
            <span className="text-foreground">{preview}</span>
          </p>
        ),
      )}
    </>
  );
}

function ClarifyOptionInputs({
  turnId,
  question,
  options,
  optionsAsButtons,
  answered,
  givenAnswer,
  locked,
  writingOwn,
  shownSelected,
  onAnswer,
  onWriteOwn,
  onSelect,
}: {
  readonly turnId: string;
  readonly question: string;
  readonly options: readonly string[];
  readonly optionsAsButtons: boolean;
  readonly answered: boolean;
  readonly givenAnswer: string;
  readonly locked: boolean;
  readonly writingOwn: boolean;
  readonly shownSelected: string;
  readonly onAnswer: (answer: string) => void;
  readonly onWriteOwn: () => void;
  readonly onSelect: (value: string) => void;
}) {
  const t = useTranslation();
  const { Button, Field, Input } = usePrimitives();
  if (optionsAsButtons) {
    return (
      <fieldset aria-label={question} className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        {options.map((option, index) => (
          <Button
            key={option}
            type="button"
            variant="primary"
            pressed={answered && option === givenAnswer}
            className={`${BOARD_PRIMARY_BUTTON_CLASS} disabled:aria-pressed:opacity-100`}
            onClick={() => onAnswer(option)}
            disabled={locked}
            testId={`ai-agent-clarify-option-${turnId}-${index}`}
          >
            {option}
          </Button>
        ))}
        {answered || writingOwn ? null : (
          <Button
            type="button"
            variant="link"
            className="ml-auto"
            onClick={onWriteOwn}
            disabled={locked}
            testId={`ai-agent-clarify-write-own-${turnId}`}
          >
            {t("ai-agent:ui.clarifyWriteOwn")}
          </Button>
        )}
      </fieldset>
    );
  }
  if (options.length === 0) return null;
  return (
    <Field id={`ai-agent-clarify-options-${turnId}`} label={question} hideLabel>
      <Input
        kind="select"
        id={`ai-agent-clarify-options-${turnId}`}
        name={`ai-agent-clarify-${turnId}`}
        value={shownSelected}
        onChange={onSelect}
        options={options.map((option) => ({
          value: option,
          label: option,
          disabled: answered && option !== givenAnswer,
        }))}
        disabled={locked && !answered}
      />
    </Field>
  );
}

function ClarifyFreeTextInput({
  turnId,
  value,
  locked,
  onChange,
}: {
  readonly turnId: string;
  readonly value: string;
  readonly locked: boolean;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  const label = t("ai-agent:ui.clarifyFreeTextPlaceholder");
  const id = `ai-agent-clarify-freetext-${turnId}`;
  return (
    <Field id={id} label={label} hideLabel>
      <Input
        kind="text"
        id={id}
        name={`ai-agent-clarify-freetext-${turnId}`}
        value={value}
        onChange={onChange}
        placeholder={label}
        disabled={locked}
      />
    </Field>
  );
}

function ClarifySubmitRow({
  turnId,
  answered,
  visible,
  disabled,
  onSubmit,
}: {
  readonly turnId: string;
  readonly answered: boolean;
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly onSubmit: () => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  if (answered) {
    return (
      <StatusBadge
        tone="muted"
        className="self-start"
        testId={`ai-agent-clarify-answered-${turnId}`}
      >
        {t("ai-agent:ui.clarifyAnswered")}
      </StatusBadge>
    );
  }
  if (!visible) return null;
  return (
    <Button
      type="button"
      onClick={onSubmit}
      disabled={disabled}
      testId={`ai-agent-clarify-submit-${turnId}`}
    >
      {t("ai-agent:ui.clarifySubmit")}
    </Button>
  );
}

function ClarifyControls({
  turnId,
  payload,
}: {
  readonly turnId: string;
  readonly payload: ClarifyTurnPayload;
}) {
  const { send, status, turns } = useAgentState();
  const sendContext = useTurnSendContext();
  const [selected, setSelected] = useState<string | null>(null);
  const [freeText, setFreeText] = useState("");
  const [writingOwn, setWritingOwn] = useState(false);
  // The conversation is the source of truth: a second answer would start another agent run on the
  // same question, and the lock must survive a reload.
  const answerTurn = turns.find((turn) => turn.answersTurnId === turnId);
  const answered = answerTurn !== undefined;
  const givenAnswer =
    answerTurn?.payload.kind === "text" ? stripDisplayControlChars(answerTurn.payload.text) : "";
  const locked = answered || status === "streaming";

  const answerWith = useCallback(
    (answer: string) => {
      if (answer.length === 0 || locked) {
        return;
      }
      void send(answer, { answersTurnId: turnId, ...sendContext });
    },
    [locked, send, turnId, sendContext],
  );
  const submit = useCallback(
    () => answerWith(selected ?? freeText.trim()),
    [answerWith, selected, freeText],
  );

  // payload.question is LLM-generated -- same spoofing class as a hostile
  // record label (bidi override, fake newline+checkmark), see label.ts.
  const question = stripDisplayControlChars(payload.question);
  // An option is the answer sent back on submit, so it gets the same strip as
  // the question but never sanitizeAgentLabel's truncation — a "…"-cut answer
  // no longer matches the option the model offered.
  // Stripping can leave an empty option or collapse two options into one.
  const choices = uniqueClarifyChoices(payload.options ?? []);
  const options = choices.map((choice) => choice.label);

  const { shownSelected, shownFreeText, optionsAsButtons, freeTextVisible } = clarifyInputView({
    options,
    answered,
    givenAnswer,
    selected,
    freeText,
    writingOwn,
  });

  const hasPreviews = choices.some((choice) => choice.preview !== undefined);

  return (
    <>
      {hasPreviews ? (
        <div className="flex flex-col gap-3 px-3.5 py-3">
          <ClarifyPreviews turnId={turnId} choices={choices} />
        </div>
      ) : null}
      <div className={`flex flex-col gap-2 px-3.5 py-3 ${hasPreviews ? "border-t" : ""}`}>
        <ClarifyOptionInputs
          turnId={turnId}
          question={question}
          options={options}
          optionsAsButtons={optionsAsButtons}
          answered={answered}
          givenAnswer={givenAnswer}
          locked={locked}
          writingOwn={writingOwn}
          shownSelected={shownSelected}
          onAnswer={answerWith}
          onWriteOwn={() => setWritingOwn(true)}
          onSelect={setSelected}
        />
        {freeTextVisible ? (
          <ClarifyFreeTextInput
            turnId={turnId}
            value={shownFreeText}
            locked={locked}
            onChange={(value) => {
              setSelected(null);
              setFreeText(value);
            }}
          />
        ) : null}
        <ClarifySubmitRow
          turnId={turnId}
          answered={answered}
          visible={freeTextVisible || selected !== null}
          disabled={locked || (selected === null && freeText.trim().length === 0)}
          onSubmit={submit}
        />
      </div>
    </>
  );
}

export function ClarifyTurn({
  turnId,
  payload,
}: {
  readonly turnId: string;
  readonly payload: ClarifyTurnPayload;
}) {
  const { Card } = usePrimitives();
  return (
    <Card options={{ padded: false, radius: "lg" }} testId={`ai-agent-clarify-${turnId}`}>
      <div className="border-b px-3.5 py-3">
        <ClarifyQuestion payload={payload} />
      </div>
      <ClarifyControls turnId={turnId} payload={payload} />
    </Card>
  );
}
