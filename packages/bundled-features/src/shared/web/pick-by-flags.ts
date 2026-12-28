export function pickByFlags<T>(
  first: boolean,
  second: boolean,
  choices: {
    readonly both: T;
    readonly firstOnly: T;
    readonly secondOnly: T;
    readonly neither: T;
  },
): T {
  if (first) return second ? choices.both : choices.firstOnly;
  return second ? choices.secondOnly : choices.neither;
}
