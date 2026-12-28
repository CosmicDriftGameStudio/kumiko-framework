import { VoiceCaptureScreen } from "@cosmicdrift/kumiko-ai-agent/web";
import { useNav, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FEATURE_NAME } from "../constants.ts";
import { NewEntrySheet } from "./new-entry-sheet.tsx";
import { useNoteOrPlan } from "./use-note-or-plan.ts";
import { isOrderFileRoute, isTodayRoute } from "./use-open-work-order.ts";

export function NewEntryLauncher(): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { route } = useNav();
  const { submitText } = useNoteOrPlan();
  const [open, setOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [unsavedText, setUnsavedText] = useState<string>();
  const screenId = route?.screenId;
  if (!isTodayRoute(screenId) && !isOrderFileRoute(screenId)) return null;
  return (
    <>
      {open && (
        <NewEntrySheet
          {...(unsavedText !== undefined && { unsavedText })}
          onClose={() => {
            setOpen(false);
            setUnsavedText(undefined);
          }}
          onSpeak={() => {
            setUnsavedText(undefined);
            setOpen(false);
            setVoiceOpen(true);
          }}
        />
      )}
      <VoiceCaptureScreen
        open={voiceOpen}
        title={t(`${FEATURE_NAME}:new.speak.title`)}
        hint={t(`${FEATURE_NAME}:new.voice.hint`)}
        onCancel={() => setVoiceOpen(false)}
        onTranscript={(spoken, { interrupted } = { interrupted: false }) => {
          const saved = interrupted ? Promise.resolve(false) : submitText(spoken, "voice");
          void saved.then((done) => {
            setVoiceOpen(false);
            if (done) return;
            setUnsavedText(spoken);
            setOpen(true);
          });
        }}
      />
      <div className="fixed right-4 bottom-6 z-40">
        <Button
          variant="primary"
          testId="new-entry-button"
          className="h-12 gap-2 rounded-full px-5"
          onClick={() => setOpen(true)}
        >
          <Plus aria-hidden="true" className="size-5" />
          {t(`${FEATURE_NAME}:new.button`)}
        </Button>
      </div>
    </>
  );
}
