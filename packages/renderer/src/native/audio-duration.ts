const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const UNKNOWN_DURATION = "–";

/** m:ss like Voice Memos, h:mm:ss from one hour on; a length that is not known yet or not finite reads as a dash. */
export function formatAudioDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return UNKNOWN_DURATION;
  const whole = Math.max(0, Math.round(seconds));
  const rest = String(whole % SECONDS_PER_MINUTE).padStart(2, "0");
  if (whole < SECONDS_PER_HOUR) return `${Math.floor(whole / SECONDS_PER_MINUTE)}:${rest}`;
  const minutes = String(Math.floor((whole % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)).padStart(
    2,
    "0",
  );
  return `${Math.floor(whole / SECONDS_PER_HOUR)}:${minutes}:${rest}`;
}

const SHORT_FILE_SECONDS = 60;
const SHORT_JUMP_SECONDS = 5;
const LONG_JUMP_SECONDS = 15;

export function clampSeconds(seconds: number, durationSeconds: number): number {
  return Math.min(Math.max(seconds, 0), durationSeconds);
}

/** How far the accessibility increment and decrement actions jump. */
export function jumpStepSeconds(durationSeconds: number): number {
  return durationSeconds < SHORT_FILE_SECONDS ? SHORT_JUMP_SECONDS : LONG_JUMP_SECONDS;
}

/** The position a touch at `offsetX` of a bar `barWidth` wide stands for. */
export function secondsAtOffset(
  offsetX: number,
  barWidth: number,
  durationSeconds: number,
): number {
  if (barWidth <= 0) return 0;
  return clampSeconds((offsetX / barWidth) * durationSeconds, durationSeconds);
}
