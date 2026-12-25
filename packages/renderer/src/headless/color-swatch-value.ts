const SIX_DIGIT_HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function colorSwatchValue(value: string, fallback: string): string {
  return SIX_DIGIT_HEX_COLOR.test(value) ? value : fallback;
}
