import { niceCeil } from "../../app/chart-scale.ts";

const STEP_MULTIPLIERS = [1, 2, 5, 10] as const;
const MIN_TICKS = 2;
const MAX_TICKS = 20;

/** Evenly spaced round tick values covering min..max; the outer ticks may lie beyond the data. */
export function niceTicks(min: number, max: number, tickCount: number): readonly number[] {
  const count = Math.max(MIN_TICKS, Math.min(MAX_TICKS, Math.round(tickCount)));
  if (min === max) return [min, min + 1];
  const raw = (max - min) / (count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  // The tolerance keeps an exact multiple (raw 20 -> 20) from jumping to the next step through float noise.
  const step =
    STEP_MULTIPLIERS.map((multiplier) => multiplier * magnitude).find(
      (candidate) => candidate >= raw * (1 - 1e-9),
    ) ?? 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const length = Math.round((end - start) / step) + 1;
  return Array.from({ length }, (_, i) => Number((start + i * step).toFixed(decimals)));
}

const ROUND_STEP_MULTIPLIERS = [1, 2, 2.5, 3, 4, 5, 10] as const;
// Five labels first; four or six only when they end lower.
const ROUND_INTERVAL_COUNTS = [4, 5, 3] as const;
const MAX_UNIT_STEPS = 5;

function roundStepAtLeast(raw: number, wholeNumbers: boolean): number {
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ROUND_STEP_MULTIPLIERS.map((multiplier) => multiplier * magnitude).find(
    (candidate) => candidate >= raw * (1 - 1e-9) && (!wholeNumbers || Number.isInteger(candidate)),
  );
  return step ?? 10 * magnitude;
}

/** Round ticks from 0 to the lowest round top that covers `dataMax`, usually 4 to 6 of them. */
export function roundAxisTicks(dataMax: number, wholeNumbers: boolean): readonly number[] {
  const max = dataMax > 0 ? dataMax : 1;
  let best: { readonly step: number; readonly intervals: number } | undefined;
  // Small counts read 0, 1, 2, 3: more labels would need fractions.
  if (wholeNumbers && max <= MAX_UNIT_STEPS) best = { step: 1, intervals: Math.ceil(max) };
  else {
    for (const intervals of ROUND_INTERVAL_COUNTS) {
      const step = roundStepAtLeast(max / intervals, wholeNumbers);
      if (best === undefined || step * intervals < best.step * best.intervals * (1 - 1e-9)) {
        best = { step, intervals };
      }
    }
  }
  const { step, intervals } = best ?? { step: max, intervals: 1 };
  return Array.from({ length: intervals + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

// Floors and reads NaN as the minimum; niceTicks rounds instead.
function clampTickCount(requested: number): number {
  return Math.min(MAX_TICKS, Math.max(MIN_TICKS, Math.floor(requested) || MIN_TICKS));
}

export function evenlySpaced(count: number): readonly number[] {
  const n = clampTickCount(count);
  return Array.from({ length: n }, (_, i) => i / (n - 1));
}

// Whole-number data gets whole-number ticks only, so a maximum of 1 reads 0 and 1 instead of 0, 0.5, 1.
export function niceYTicks(
  max: number,
  tickCount: number,
  wholeNumbers = false,
): readonly number[] {
  const requested = clampTickCount(tickCount);
  const step = wholeNumbers
    ? Math.max(1, niceCeil(max / (requested - 1)))
    : niceCeil(max / (requested - 1));
  const count = wholeNumbers
    ? Math.max(2, Math.min(requested, Math.ceil(max / step - 1e-9) + 1))
    : requested;
  // toPrecision strips float noise such as 3 * 0.2 = 0.6000000000000001 from labels and keys.
  return Array.from({ length: count }, (_, i) => Number((i * step).toPrecision(12)));
}

// An explicit yMax is the top tick as given; rounding it up to a nice step would move the scale the app pinned.
export function linearYTicks(max: number, tickCount: number): readonly number[] {
  const count = clampTickCount(tickCount);
  return Array.from({ length: count }, (_, i) => Number(((i * max) / (count - 1)).toPrecision(12)));
}
