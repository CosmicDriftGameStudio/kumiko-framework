import { CameraCapture, useTranscribePolicy } from "@cosmicdrift/kumiko-ai-agent/web";
import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Drawer, uploadFileRef } from "@cosmicdrift/kumiko-renderer/web";
import { Camera, ChevronRight, Mic, Pencil } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FEATURE_NAME, NOTE_MAX_LENGTH } from "../constants.ts";
import { useNoteOrPlan } from "./use-note-or-plan.ts";

const BACKDROP_DIM_PERCENT = 50;

type SheetStep = "menu" | "write" | "photo";

type EntryChoiceProps = {
  readonly testId: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly hint: string;
  readonly onChoose: () => void;
};

function EntryChoice({ testId, icon, title, hint, onChoose }: EntryChoiceProps): ReactNode {
  const { Button } = usePrimitives();
  return (
    <Button
      variant="ghost"
      testId={testId}
      className="h-auto w-full justify-start gap-3 px-1 py-3 text-left font-normal text-foreground"
      onClick={onChoose}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{title}</span>
        <span className="text-[13px] text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Button>
  );
}

export type NewEntrySheetProps = {
  readonly onClose: () => void;
  readonly onSpeak: () => void;
  /** Dictated text that could not be saved; opens the write step with it and the error. */
  readonly unsavedText?: string;
};

export function NewEntrySheet({ onClose, onSpeak, unsavedText }: NewEntrySheetProps): ReactNode {
  const t = useTranslation();
  const { Banner, Button, Field, Input } = usePrimitives();
  const { order, assistantReady, pending, saveNote, submitText } = useNoteOrPlan();
  const transcribe = useTranscribePolicy();
  const [step, setStep] = useState<SheetStep>(unsavedText === undefined ? "menu" : "write");
  const [text, setText] = useState(unsavedText ?? "");
  const [failed, setFailed] = useState(unsavedText !== undefined);
  // Kept until the note is saved: the camera is gone by then and nobody else holds the file.
  const [photo, setPhoto] = useState<File>();

  const finish = async (saved: Promise<boolean>): Promise<void> => {
    setFailed(false);
    if (await saved) onClose();
    else setFailed(true);
  };
  const sendPhoto = async (file: File): Promise<void> => {
    setPhoto(file);
    setFailed(false);
    try {
      const fileRefId = await uploadFileRef(file, { entityType: "field-note", fieldName: "photo" });
      await finish(saveNote(t(`${FEATURE_NAME}:new.photo-note`), "photo", fileRefId));
    } catch {
      setFailed(true);
    }
  };
  const backToMenu = (): void => {
    setPhoto(undefined);
    setFailed(false);
    setStep("menu");
  };
  // CameraCapture calls onClose right after onUse; that must not drop the photo being sent.
  const leaveCamera = (): void => setStep("menu");
  const sendingPhoto = photo !== undefined && !failed;
  const view = photo === undefined ? step : "sending";

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open && !sendingPhoto) onClose();
      }}
      side="bottom"
      testId="new-entry-sheet"
      title={t(`${FEATURE_NAME}:new.title`)}
      description={t(`${FEATURE_NAME}:new.help`)}
      showCloseButton={false}
      backdrop={{ dimPercent: BACKDROP_DIM_PERCENT }}
      {...(view !== "photo" &&
        !sendingPhoto && {
          footer: (
            <Button
              variant="secondary"
              testId="new-entry-cancel"
              className="w-full border-transparent bg-muted"
              onClick={view === "menu" ? onClose : backToMenu}
            >
              {t(`${FEATURE_NAME}:new.cancel`)}
            </Button>
          ),
        })}
    >
      <div className="flex flex-col gap-1 pb-3">
        {order !== null && view !== "menu" && (
          <span className="text-[13px] text-muted-foreground" data-testid="new-entry-reference">
            {t(`${FEATURE_NAME}:new.on-order`, { number: order.number })}
          </span>
        )}
        {view === "menu" && (
          <>
            {transcribe.enabled && (
              <EntryChoice
                testId="new-entry-speak"
                icon={<Mic aria-hidden="true" className="size-5" />}
                title={t(`${FEATURE_NAME}:new.speak.title`)}
                hint={t(`${FEATURE_NAME}:new.speak.hint`)}
                onChoose={onSpeak}
              />
            )}
            <EntryChoice
              testId="new-entry-photo"
              icon={<Camera aria-hidden="true" className="size-5" />}
              title={t(`${FEATURE_NAME}:new.photo.title`)}
              hint={t(`${FEATURE_NAME}:new.photo.hint`)}
              onChoose={() => setStep("photo")}
            />
            <EntryChoice
              testId="new-entry-write"
              icon={<Pencil aria-hidden="true" className="size-5" />}
              title={t(`${FEATURE_NAME}:new.write.title`)}
              hint={t(`${FEATURE_NAME}:new.write.hint`)}
              onChoose={() => setStep("write")}
            />
          </>
        )}
        {view === "photo" && (
          <CameraCapture onUse={(file) => void sendPhoto(file)} onClose={leaveCamera} />
        )}
        {sendingPhoto && (
          <span className="py-3" data-testid="new-entry-photo-sending">
            {t(`${FEATURE_NAME}:new.photo.sending`)}
          </span>
        )}
        {view === "write" && (
          <div className="flex flex-col gap-3">
            <Field id="new-entry-text" label={t(`${FEATURE_NAME}:new.write.title`)} hideLabel>
              <Input
                kind="textarea"
                id="new-entry-text"
                name="new-entry-text"
                rows={5}
                value={text}
                placeholder={t(`${FEATURE_NAME}:new.placeholder`)}
                onChange={(next) => setText(next.slice(0, NOTE_MAX_LENGTH))}
              />
            </Field>
            <Button
              variant="primary"
              testId="new-entry-submit"
              disabled={text.trim() === ""}
              loading={pending}
              onClick={() => void finish(submitText(text.trim(), "write"))}
            >
              {t(`${FEATURE_NAME}:new.${assistantReady ? "plan" : "submit"}`)}
            </Button>
          </div>
        )}
        {failed && (
          <Banner variant="error" testId="new-entry-error">
            {t(`${FEATURE_NAME}:new.error`)}
          </Banner>
        )}
        {failed && photo !== undefined && (
          <Button
            variant="primary"
            testId="new-entry-photo-retry"
            onClick={() => void sendPhoto(photo)}
          >
            {t(`${FEATURE_NAME}:new.photo.retry`)}
          </Button>
        )}
      </div>
    </Drawer>
  );
}
