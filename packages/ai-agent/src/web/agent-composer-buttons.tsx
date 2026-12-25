import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { isHandsFreeEngaged } from "../lib/agent-panel-derivations.ts";
import { BOARD_PRIMARY_BUTTON_CLASS } from "./agent-presentation.tsx";
import type { AgentPanelModel } from "./use-agent-panel-body-model.ts";

type ModelProps = { readonly model: AgentPanelModel };

function hasDraftText({ draft }: AgentPanelModel): boolean {
  return draft.inputValue.trim().length > 0;
}

type ClassNameProps = { readonly className?: string };

export function AttachToggle({ model, className }: ModelProps & ClassNameProps) {
  const { Button } = usePrimitives();
  const { t, uploads, panels } = model;
  if (uploads.policy?.enabled !== true) {
    return null;
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      icon="upload"
      ariaLabel={t("ai-agent:ui.attachToggle")}
      title={t("ai-agent:ui.attachToggle")}
      pressed={panels.showAttach}
      onClick={panels.toggleAttach}
      {...(className !== undefined && { className })}
      testId="ai-agent-attach-toggle"
    />
  );
}

export function CameraToggle({ model, className }: ModelProps & ClassNameProps) {
  const { Button } = usePrimitives();
  const { t, panels } = model;
  if (!panels.cameraAvailable) {
    return null;
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      icon="camera"
      ariaLabel={t("ai-agent:ui.cameraButton")}
      title={t("ai-agent:ui.cameraButton")}
      onClick={panels.toggleCameraOrPhotoPicker}
      {...(className !== undefined && { className })}
      testId="ai-agent-camera"
    />
  );
}

export function HandsFreeToggle({ model, className }: ModelProps & ClassNameProps) {
  const { Button } = usePrimitives();
  const { t, handsFreeMode } = model;
  const { handsFree } = handsFreeMode;
  if (!handsFreeMode.handsFreeAvailable) {
    return null;
  }
  const engaged = isHandsFreeEngaged(handsFree.state);
  return (
    <span className="flex items-center gap-1">
      <Button
        ref={handsFreeMode.setHandsFreeButton}
        type="button"
        variant={engaged ? "primary" : "ghost"}
        size="icon"
        icon="headphones"
        ariaLabel={t("ai-agent:ui.handsFreeToggle")}
        title={t("ai-agent:ui.handsFreeToggle")}
        pressed={engaged}
        onClick={handsFree.toggle}
        {...(className !== undefined && { className })}
        testId="ai-agent-hands-free"
      />
    </span>
  );
}

export function VoiceToggle({ model, className }: ModelProps & { readonly className?: string }) {
  const { Button } = usePrimitives();
  const { t, dictation, handsFreeMode } = model;
  const { dictation: recorder } = dictation;
  if (!dictation.voiceAvailable) {
    return null;
  }
  return (
    <Button
      ref={dictation.setMicButton}
      type="button"
      variant="primary"
      size="icon"
      icon={recorder.recording ? "circle-stop" : "mic"}
      ariaLabel={t("ai-agent:ui.voiceToggle")}
      title={dictation.micLabel}
      pressed={recorder.recording}
      onClick={() => {
        if (!handsFreeMode.pushToTalk.consumeHoldClick()) dictation.toggleDictation();
      }}
      disabled={recorder.pending || handsFreeMode.handsFreeRunning}
      className={
        className ??
        `size-8 touch-none select-none rounded-full border-transparent bg-primary text-primary-foreground ring-0 hover:bg-primary/90 ${hasDraftText(model) && !recorder.recording ? "max-md:hidden" : ""}`
      }
      testId="ai-agent-voice"
    />
  );
}

function FieldSendOrAbort({ model }: ModelProps) {
  const { Button } = usePrimitives();
  const { t, agent, sending } = model;
  if (agent.status === "streaming") {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        icon="circle-stop"
        ariaLabel={t("ai-agent:ui.abort")}
        title={t("ai-agent:ui.abort")}
        onClick={agent.abort}
        testId="ai-agent-abort"
      />
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      icon="arrow-right"
      ariaLabel={t("ai-agent:ui.send")}
      title={t("ai-agent:ui.send")}
      onClick={sending.handleSend}
      disabled={sending.attachmentsReading}
      className={hasDraftText(model) ? "" : "hidden"}
      testId="ai-agent-send"
    />
  );
}

/** Attach, camera, hands-free, mic and send/abort inside the message field; send appears with the first typed character and takes the mic's place on a phone, where four 44px targets would not leave room for text. */
export function ComposerFieldActions({ model }: ModelProps) {
  return (
    <div className="absolute right-1.5 bottom-1.5 z-10 flex items-center gap-0.5">
      <AttachToggle model={model} />
      <CameraToggle model={model} />
      <HandsFreeToggle model={model} />
      <VoiceToggle model={model} />
      <FieldSendOrAbort model={model} />
    </div>
  );
}

export function CompactSendOrAbort({ model }: ModelProps) {
  const { Button } = usePrimitives();
  const { t, agent, sending } = model;
  if (agent.status === "streaming") {
    return (
      <Button
        type="button"
        variant="secondary"
        size="icon"
        icon="circle-stop"
        ariaLabel={t("ai-agent:ui.abort")}
        title={t("ai-agent:ui.abort")}
        onClick={agent.abort}
        testId="ai-agent-abort"
      />
    );
  }
  return (
    <Button
      type="button"
      size="icon"
      icon="arrow-right"
      ariaLabel={t("ai-agent:ui.send")}
      title={t("ai-agent:ui.send")}
      onClick={sending.handleSend}
      disabled={sending.attachmentsReading}
      testId="ai-agent-send"
    />
  );
}

export function DockedSendOrAbort({ model }: ModelProps) {
  const { Button } = usePrimitives();
  const { t, agent, sending } = model;
  if (agent.status === "streaming") {
    return <CompactSendOrAbort model={model} />;
  }
  return (
    <Button
      type="button"
      onClick={sending.handleSend}
      disabled={sending.attachmentsReading}
      className={BOARD_PRIMARY_BUTTON_CLASS}
      testId="ai-agent-send"
    >
      {t("ai-agent:ui.send")}
    </Button>
  );
}
