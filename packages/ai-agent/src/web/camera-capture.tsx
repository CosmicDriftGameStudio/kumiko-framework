import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useCallback, useEffect, useRef, useState } from "react";
import { stopStream } from "../lib/stop-stream.ts";
import { imageSourceToJpegFile } from "./downscale-image.ts";

type CameraState =
  | { readonly kind: "starting" }
  | { readonly kind: "live" }
  | { readonly kind: "error" }
  | { readonly kind: "captured"; readonly file: File; readonly previewUrl: string };

export type CameraCaptureProps = {
  readonly onUse: (file: File) => void;
  readonly onClose: () => void;
};

export function CameraCapture({ onUse, onClose }: CameraCaptureProps) {
  const t = useTranslation();
  const { Button, Text } = usePrimitives();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<CameraState>({ kind: "starting" });
  // Bumped per (re)start so a stream that resolves after unmount or retake is stopped instead of leaked.
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/plugin: DOM integration: acquires and releases the camera MediaStream, no framework equivalent
  useEffect(() => {
    // Reading `attempt` ties the effect to retake; the value itself only restarts the stream.
    void attempt;
    let cancelled = false;
    setState({ kind: "starting" });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stopStream(stream);
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setState({ kind: "live" });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error" });
      });
    return () => {
      cancelled = true;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, [attempt]);

  // biome-ignore lint/plugin: DOM integration: releases the still-image object URL
  useEffect(() => {
    if (state.kind !== "captured") return;
    return () => URL.revokeObjectURL(state.previewUrl);
  }, [state]);

  const shoot = useCallback(async () => {
    const video = videoRef.current;
    if (video === null) return;
    try {
      const file = await imageSourceToJpegFile(video, video.videoWidth, video.videoHeight);
      stopStream(streamRef.current);
      streamRef.current = null;
      setState({ kind: "captured", file, previewUrl: URL.createObjectURL(file) });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  const use = useCallback(() => {
    if (state.kind !== "captured") return;
    stopStream(streamRef.current);
    onUse(state.file);
    onClose();
  }, [state, onUse, onClose]);

  return (
    <div className="flex flex-col gap-3 py-3" data-testid="ai-agent-camera-view">
      {state.kind === "error" ? (
        <Text testId="ai-agent-camera-error">{t("ai-agent:ui.cameraError")}</Text>
      ) : state.kind === "captured" ? (
        <img
          src={state.previewUrl}
          alt={t("ai-agent:ui.cameraPreviewAlt")}
          className="max-h-80 w-full rounded-md object-contain"
        />
      ) : (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="max-h-80 w-full rounded-md bg-muted object-contain"
          data-testid="ai-agent-camera-video"
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {state.kind === "live" ? (
          <Button type="button" onClick={() => void shoot()} testId="ai-agent-camera-shoot">
            {t("ai-agent:ui.cameraShoot")}
          </Button>
        ) : null}
        {state.kind === "captured" ? (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAttempt((current) => current + 1)}
              testId="ai-agent-camera-retake"
            >
              {t("ai-agent:ui.cameraRetake")}
            </Button>
            <Button type="button" onClick={use} testId="ai-agent-camera-use">
              {t("ai-agent:ui.cameraUse")}
            </Button>
          </>
        ) : null}
        <Button type="button" variant="secondary" onClick={onClose} testId="ai-agent-camera-cancel">
          {t("ai-agent:ui.cameraCancel")}
        </Button>
      </div>
    </div>
  );
}
