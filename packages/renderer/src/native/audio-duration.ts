const SECONDS_PER_MINUTE = 60;

/** m:ss like Voice Memos; a length that is not known yet or not finite reads as 0:00. */
export function formatAudioDuration(seconds: number | undefined): string {
  const whole =
    seconds === undefined || !Number.isFinite(seconds) ? 0 : Math.max(0, Math.round(seconds));
  const rest = whole % SECONDS_PER_MINUTE;
  return `${Math.floor(whole / SECONDS_PER_MINUTE)}:${String(rest).padStart(2, "0")}`;
}
