const SECONDS_PER_MINUTE = 60;
const UNKNOWN_DURATION = "–";

/** m:ss like Voice Memos; a length that is not known yet or not finite reads as a dash. */
export function formatAudioDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return UNKNOWN_DURATION;
  const whole = Math.max(0, Math.round(seconds));
  const rest = whole % SECONDS_PER_MINUTE;
  return `${Math.floor(whole / SECONDS_PER_MINUTE)}:${String(rest).padStart(2, "0")}`;
}
