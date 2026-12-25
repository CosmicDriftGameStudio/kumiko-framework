import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { Icon, UploadZone } from "@cosmicdrift/kumiko-renderer/web";
import type { KeyboardEvent } from "react";
import { acceptedExtensions } from "../lib/attachment-state.ts";
import { fieldEndPaddingClass } from "../lib/composer-field-padding.ts";
import {
  AttachToggle,
  CameraToggle,
  CompactSendOrAbort,
  ComposerFieldActions,
  DockedSendOrAbort,
  HandsFreeToggle,
  VoiceToggle,
} from "./agent-composer-buttons.tsx";
import { ComposerStatus } from "./agent-composer-status.tsx";
import { BOARD_ICON_BUTTON_CLASS, useIsDockedPresentation } from "./agent-presentation.tsx";
import { SlashCommandList } from "./slash-command-list.tsx";
import type { AgentPanelModel } from "./use-agent-panel-body-model.ts";
import { MESSAGE_INPUT_ID } from "./use-slash-command-menu.ts";

type ModelProps = { readonly model: AgentPanelModel };

function messageInputHandlers({ draft, dictation, sending, slashMenu }: AgentPanelModel) {
  return {
    value: draft.inputValue,
    onChange: (value: string) => {
      dictation.cancelAutoSend();
      slashMenu.handleInputChange();
      draft.setInputValue(value);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (slashMenu.handleKeyDown(event)) return;
      // Shift+Enter inserts a newline: a <textarea> doesn't submit on its own.
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        sending.handleSend();
      }
    },
  };
}

function MessageInput({ model }: ModelProps) {
  const { Field, Input } = usePrimitives();
  const { t, uploads, dictation, slashMenu } = model;
  return (
    <div onPaste={uploads.onPaste}>
      <SlashCommandList menu={slashMenu} t={t} />
      <div
        className={`relative max-md:[&_textarea]:min-h-14 max-md:[&_textarea]:py-4 [&_textarea]:placeholder:text-sm [&_textarea]:max-h-40 [&_textarea]:resize-none [&_textarea]:overflow-y-auto [&_textarea]:[field-sizing:content] ${fieldEndPaddingClass(model)}`}
      >
        <Field id={MESSAGE_INPUT_ID} label={t("ai-agent:ui.composerPlaceholder")} hideLabel>
          <Input
            kind="textarea"
            id={MESSAGE_INPUT_ID}
            name={MESSAGE_INPUT_ID}
            {...messageInputHandlers(model)}
            placeholder={t("ai-agent:ui.composerPlaceholder")}
            rows={1}
          />
        </Field>
        <ComposerFieldActions model={model} />
      </div>
      <p
        className="mt-1 hidden text-xs text-muted-foreground md:block"
        data-testid="ai-agent-composer-hint"
      >
        {t(dictation.voiceAvailable ? "ai-agent:ui.composerHintVoice" : "ai-agent:ui.composerHint")}
      </p>
    </div>
  );
}

function CompactMessageInput({ model }: ModelProps) {
  const { Field, Input } = usePrimitives();
  const { t, dictation, handsFreeMode, slashMenu } = model;
  const { dictation: recorder } = dictation;
  const micBusy = recorder.pending || handsFreeMode.handsFreeRunning;
  return (
    <div className="min-w-0 flex-1">
      <SlashCommandList menu={slashMenu} t={t} />
      <Field id={MESSAGE_INPUT_ID} label={t("ai-agent:ui.inputPlaceholderCompact")} hideLabel>
        <Input
          kind="text"
          id={MESSAGE_INPUT_ID}
          name={MESSAGE_INPUT_ID}
          {...messageInputHandlers(model)}
          placeholder={t("ai-agent:ui.inputPlaceholderCompact")}
          {...(dictation.voiceAvailable && {
            endAction: {
              icon: <Icon name={recorder.recording ? "circle-stop" : "mic"} />,
              ariaLabel: t("ai-agent:ui.voiceToggle"),
              pressed: recorder.recording,
              onClick: () => {
                if (!micBusy) dictation.toggleDictation();
              },
            },
          })}
        />
      </Field>
    </div>
  );
}

function UploadZones({ model }: ModelProps) {
  const { t, uploads, panels } = model;
  const { policy } = uploads;
  if (!policy) {
    return null;
  }
  return (
    <>
      {panels.showPhotoPicker ? (
        <UploadZone
          onUpload={uploads.upload}
          title={t("ai-agent:ui.cameraButton")}
          accept={["image/*"]}
          capture="environment"
          multiple={false}
          testId="ai-agent-photo-zone"
        />
      ) : null}
      {panels.showAttach ? (
        <UploadZone
          onUpload={uploads.upload}
          title={t("ai-agent:ui.attachZoneTitle")}
          accept={acceptedExtensions(policy)}
          multiple
          testId="ai-agent-attach-zone"
        />
      ) : null}
    </>
  );
}

function CompactComposer({ model }: ModelProps) {
  return (
    <div className="border-t py-3">
      <div className="flex w-full flex-col gap-2">
        <div className="flex items-center gap-2" onPaste={model.uploads.onPaste}>
          <CompactMessageInput model={model} />
          <CompactSendOrAbort model={model} />
        </div>
        <ComposerStatus model={model} />
      </div>
    </div>
  );
}

function DockedMessageInput({ model }: ModelProps) {
  const { Field, Input } = usePrimitives();
  const { t, draft } = model;
  const monoClass = draft.inputValue.startsWith("/") ? "[&_textarea]:font-mono" : "";
  return (
    <div
      className={`min-w-0 flex-1 [&_textarea]:max-h-40 [&_textarea]:overflow-y-auto ${monoClass}`}
    >
      <Field id={MESSAGE_INPUT_ID} label={t("ai-agent:ui.inputPlaceholderDocked")} hideLabel>
        <Input
          kind="textarea"
          id={MESSAGE_INPUT_ID}
          name={MESSAGE_INPUT_ID}
          {...messageInputHandlers(model)}
          placeholder={t("ai-agent:ui.inputPlaceholderDocked")}
          rows={1}
        />
      </Field>
    </div>
  );
}

function DockedComposer({ model }: ModelProps) {
  const { t, uploads } = model;
  return (
    <div className="relative border-t px-[18px] pt-3 pb-3.5">
      <SlashCommandList menu={model.slashMenu} t={t} />
      <div className="flex w-full flex-col gap-2.5">
        <div
          className="ai-agent-composer-input flex items-start px-3 py-2.5 text-[13.5px]"
          onPaste={uploads.onPaste}
        >
          <DockedMessageInput model={model} />
        </div>
        <UploadZones model={model} />
        <div className="flex items-center gap-2">
          <AttachToggle model={model} className={BOARD_ICON_BUTTON_CLASS} />
          <CameraToggle model={model} className={BOARD_ICON_BUTTON_CLASS} />
          <VoiceToggle model={model} className={BOARD_ICON_BUTTON_CLASS} />
          <HandsFreeToggle model={model} className={BOARD_ICON_BUTTON_CLASS} />
          <span className="ml-auto">
            <DockedSendOrAbort model={model} />
          </span>
        </div>
        <ComposerStatus model={model} />
      </div>
    </div>
  );
}

export function AgentComposer({ model }: ModelProps) {
  const docked = useIsDockedPresentation();
  if (model.compact) {
    return <CompactComposer model={model} />;
  }
  if (docked) {
    return <DockedComposer model={model} />;
  }
  return (
    <div className="border-t py-3">
      <div className="flex w-full flex-col gap-2">
        <MessageInput model={model} />
        <UploadZones model={model} />
        <ComposerStatus model={model} />
      </div>
    </div>
  );
}
