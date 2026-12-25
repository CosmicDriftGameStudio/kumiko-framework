// @runtime client
const LEVEL_RING_SCALE_CLASSES = ["scale-100", "scale-105", "scale-110"] as const;

/** `meterPosition` is the perceptual 0..1 level from `meterPosition()` in the audio-level hook module. */
export function levelRingScaleClass(meterPosition: number): string {
  const step = Math.min(
    LEVEL_RING_SCALE_CLASSES.length - 1,
    Math.floor(meterPosition * LEVEL_RING_SCALE_CLASSES.length),
  );
  return LEVEL_RING_SCALE_CLASSES[step] ?? "scale-100";
}
