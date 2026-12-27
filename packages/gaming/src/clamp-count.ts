export const clampCount = (
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
) =>
  value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.min(max, Math.max(min, Math.trunc(value)));
