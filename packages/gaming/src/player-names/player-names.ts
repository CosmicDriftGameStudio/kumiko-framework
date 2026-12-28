import * as z from "zod";
import { DEFAULT_NAME_WORD_LISTS, type NameWordLists } from "./word-lists.ts";

const DIGITS: Readonly<Record<string, string>> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
};
// Tried beside DIGITS, not instead: in "fu9ck" the 9 only separates.
const MORE_DIGITS: Readonly<Record<string, string>> = { ...DIGITS, "8": "b", "9": "g" };

// Letters and zeros of other writing systems that look like Latin ones.
const LOOKALIKES: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ["аαɑ", "a"],
    ["вβ", "b"],
    ["сϲ", "c"],
    ["ԁ", "d"],
    ["еεє", "e"],
    ["ɡ", "g"],
    ["нһη", "h"],
    ["іιıї", "i"],
    ["јϳ", "j"],
    ["кκ", "k"],
    // Hebrew vav and final nun, Arabic alef
    ["וןا", "l"],
    ["мμ", "m"],
    ["пν", "n"],
    ["оοσ", "o"],
    // round letters: Hebrew samekh, Arabic heh, Oriya, Malayalam, Myanmar, Ethiopic, Hangul ieung
    ["סهہھەଠഠဝዐᄋ", "o"],
    ["०০੦૦୦௦౦೦൦๐໐၀០߀۵٥", "o"],
    ["рρ", "p"],
    ["ѕ", "s"],
    ["тτ", "t"],
    ["уγυ", "y"],
    ["хχ", "x"],
    ["ζ", "z"],
  ].flatMap(([others = "", latin = ""]) => [...others].map((other) => [other, latin])),
);

const LATIN = "a-zß-öø-ÿ\\u0100-\\u017f\\u01a0\\u01a1\\u01af\\u01b0\\u0218-\\u021b\\u1e00-\\u1eff";

// Writing systems a name may mix with Latin; their few letters that pass for Latin ones are in
// LOOKALIKES, so the word lists and the key see the Latin letter.
const BESIDE_LATIN: readonly string[] = [
  ..."Arabic Bengali Devanagari Ethiopic Gujarati Gurmukhi Hebrew Javanese Kannada Khmer".split(
    " ",
  ),
  ..."Lao Malayalam Mongolian Myanmar Oriya Sinhala Tamil Telugu Thai Tibetan".split(" "),
];

/**
 * Character class contents, one per allowed mix; all letters of a name must come from the same
 * entry. Latin goes without the phonetic letters, which look like others. Greek, Cyrillic, Georgian
 * and Armenian stay unmixed: too many of their letters pass for Latin ones.
 */
export const DEFAULT_NAME_ALPHABETS: readonly string[] = [
  `${LATIN}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー`,
  `${LATIN}\\p{Script=Hangul}`,
  ...BESIDE_LATIN.map((script) => `${LATIN}\\p{Script=${script}}`),
  "\\p{Script=Greek}",
  "\\p{Script=Cyrillic}",
  "\\p{Script=Georgian}",
  "\\p{Script=Armenian}",
];

export const NameProblems = {
  tooShort: "too-short",
  tooLong: "too-long",
  /**
   * A listed word, a mix of writing systems, an invisible character, a leading combining mark or
   * nothing visible.
   */
  notAllowed: "not-allowed",
} as const;
export type NameProblem = (typeof NameProblems)[keyof typeof NameProblems];

export type NameCheck =
  | {
      readonly isAllowed: true;
      /** What to store: trimmed, runs of spaces collapsed. */
      readonly name: string;
      /** Store it under a unique index to refuse look-alikes. */
      readonly key: string;
    }
  | { readonly isAllowed: false; readonly problem: NameProblem };

export type StoredNameWordLists = NameWordLists & {
  /**
   * How a stored name is compared with these lists. `"folded"` (default) reads it like a new name,
   * with accents and look-alikes merged; `"literal"` ignores case, separators and digit spellings
   * but merges neither accents nor look-alikes.
   */
  readonly matching?: "folded" | "literal";
};

export type NameRulesOptions = {
  /**
   * In code points, so that no name a client counting code points accepted is refused: a single
   * flag has two. Something in the name must be visible.
   */
  readonly minLength: number;
  /**
   * In characters as people see them (an emoji counts as one). Both lengths are counted on the NFC
   * form, which is also what the schemas parse to.
   */
  readonly maxLength: number;
  /**
   * Bounds what `maxLength` cannot: one character may consist of many code points. Default four
   * times `maxLength`; set it to `maxLength` while clients that count code points read the names.
   */
  readonly maxCodePoints?: number;
  /**
   * Character class contents, such as `"\\p{L}\\p{M} -"`; a name with anything else is refused.
   * List the space if names may have one.
   */
  readonly allowedCharacters?: string;
  /** Replaces the default word lists. */
  readonly lists?: NameWordLists;
  /**
   * What `isShowable` refuses; by default the same words as `check`. May come from data: an entry
   * that could never match is left out and named in `unusableStoredEntries`.
   */
  readonly storedLists?: StoredNameWordLists;
  /** Words refused on top of `lists`. */
  readonly extraLists?: Partial<NameWordLists>;
  /** Replaces {@link DEFAULT_NAME_ALPHABETS}; `["\\p{L}"]` allows any mix of letters. */
  readonly alphabets?: readonly string[];
};

export type NameRules = {
  readonly minLength: number;
  readonly maxLength: number;
  readonly maxCodePoints: number;
  /** The length an accepted name can reach in `String.length` units: for the column that stores it. */
  readonly maxStoredLength: number;
  /** For a new or changed name. */
  readonly check: (input: string) => NameCheck;
  /** `check` as a zod schema; parses to the name to store. */
  readonly schema: z.ZodType<string, string>;
  /**
   * Only the lengths, for places that must not judge the content. Parses to the NFC form, the one
   * it counts, and changes nothing else.
   */
  readonly lengthSchema: z.ZodType<string, string>;
  /**
   * For the text of an input field: drops characters that are not allowed and cuts after whole
   * characters. Use it instead of the field's own `maxLength`, which counts differently.
   */
  readonly clip: (input: string) => string;
  /**
   * For names stored before today's rules: only `storedLists`, so that nobody's name disappears
   * over its writing system, length or form.
   */
  readonly isShowable: (storedName: string) => boolean;
  readonly keyOf: (name: string) => string;
  /** Entries of `storedLists` that are left out; report them to whoever keeps the list. */
  readonly unusableStoredEntries: readonly string[];
};

// A Latin word glued to another writing system is a word of its own, or one foreign letter would
// hide a listed word. Read on the name as typed, before look-alikes are merged.
const FOREIGN_RUN = /(?:(?!\p{Script=Latin})\p{L}\p{M}*)+/gu;
const readingsOf = (name: string): string[] => [name, name.replace(FOREIGN_RUN, " $& ")];

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cc}]+/gu;
const visibleOf = (text: string): string => text.replace(INVISIBLE, "");

// The invisible characters that change how their neighbours look: joiners in emoji and in scripts
// that join letters, variation selectors and the tags of regional flags. A joiner at the end is
// kept for `clip`, where the next character is still to be typed.
const JOINING_SCRIPTS = [
  ..."Arabic Syriac Nko Devanagari Bengali Gurmukhi Gujarati Oriya Tamil Telugu Kannada".split(" "),
  ..."Malayalam Sinhala Myanmar Khmer".split(" "),
]
  // Not Script_Extensions: the React Native engine rejects it for Khmer and others.
  .map((script) => `\\p{Script=${script}}`)
  .join("");
// Vowel marks a joiner can follow in Arabic script, which Unicode assigns to no script of its own.
const ARABIC_VOWEL_MARKS = "\\u064b-\\u0655\\u0670";
const SHAPING = [
  `(?<=[${JOINING_SCRIPTS}${ARABIC_VOWEL_MARKS}])[\\u200c\\u200d](?=[\\p{L}\\p{M}]|$)`,
  "(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\ufe0f])\\u200d(?=\\p{Extended_Pictographic}|$)",
  "(?<=[\\p{Emoji}\\p{Script=Han}])[\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]",
].join("|");
// Matched as one piece and kept: looking back over the tags from each of them is quadratic.
const FLAG_TAG_SEQUENCE = "\\u{1f3f4}[\\u{e0020}-\\u{e007e}]*\\u{e007f}";
// U+2800 is the blank braille pattern, a symbol that shows nothing
const HIDDEN = new RegExp(
  `(${FLAG_TAG_SEQUENCE})|(?!${SHAPING})[\\p{Cc}\\p{Cf}\\p{Default_Ignorable_Code_Point}\\u2800]`,
  "gu",
);
const withoutHidden = (name: string): string => name.replace(HIDDEN, "$1");
const hasHidden = (name: string): boolean => withoutHidden(name) !== name;
const LEADING_MARK = /^\p{M}/u;

const collapseSpaces = (name: string): string => name.normalize("NFC").replace(/\s+/gu, " ");
// A loop, not `/[\u200c\u200d]+$/`: that pattern rescans every run of joiners that does not reach the
// end, which is quadratic on input a client controls.
const withoutTrailingJoiners = (name: string): string => {
  let end = name.length;
  while (end > 0 && (name[end - 1] === "\u200c" || name[end - 1] === "\u200d")) end -= 1;
  return name.slice(0, end);
};
const cleanName = (name: string): string => withoutTrailingJoiners(collapseSpaces(name).trim());

/** Two names with the same key look the same in a list; store it to refuse look-alikes. */
export const nameKeyOf = (name: string): string => {
  // NFC again: letters an invisible character kept apart compose only once it is gone
  const visible = visibleOf(name.normalize("NFKC")).normalize("NFC");
  return cleanName(
    [...visible.toLowerCase()].map((letter) => LOOKALIKES[letter] ?? letter).join(""),
  );
};

// without marks, so that a name and the list are read the same way
const plainOf = (text: string): string =>
  nameKeyOf(text)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "");

// Keeps the marks, without which Hindi, Thai and Japanese read as other words; only the optional vowel
// signs and the stretching stroke of Arabic go, which anybody can add or leave out.
const nativeOf = (text: string): string =>
  nameKeyOf(text)
    .normalize("NFD")
    .replace(/[\u064b-\u065f\u0670\u0640]+/g, "")
    .normalize("NFC");

// Each finds a letter from outside its alphabet: `^(?:[letters]|\P{L})*$` backtracks exponentially,
// because the marks and digits of a script match both branches.
const outsidersOf = (alphabets: readonly string[]): RegExp[] =>
  alphabets.map((letters) => new RegExp(`(?![${letters}])\\p{L}`, "u"));

function usesOneAlphabet(name: string, outsiders: readonly RegExp[]): boolean {
  const small = name.normalize("NFKC").toLowerCase();
  return outsiders.some((outsider) => !outsider.test(small));
}

const spellingsOf = (text: string): string[] =>
  [DIGITS, MORE_DIGITS].map((digits) =>
    [...text].map((letter) => digits[letter] ?? letter).join(""),
  );

// A word typed one letter at a time, as in "s h i t".
function spelledOutOf(tokens: readonly string[]): string[] {
  const joined = [""];
  for (const token of tokens) {
    if (codePointsOf(token) === 1) joined[joined.length - 1] += token;
    else joined.push("");
  }
  return joined;
}

// Where camel case starts a new word, as in "ShitKing" or "SHITKing".
const HUMP = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu;

// Three or more of a letter in a row are stretching; keeping only three bounds backtracking.
function cappedRuns(text: string): string {
  let capped = "";
  let previous = "";
  let run = 0;
  for (const letter of text) {
    run = letter === previous ? run + 1 : 1;
    previous = letter;
    if (run <= 3) capped += letter;
  }
  return capped;
}

// For `cappedRuns` text: each letter as often as listed, or three times. Entries hold letters only,
// so nothing needs escaping.
function stretchableSource(entry: string): string {
  const runs: { letter: string; length: number }[] = [];
  for (const letter of entry) {
    const last = runs.at(-1);
    if (last?.letter === letter) last.length += 1;
    else runs.push({ letter, length: 1 });
  }
  return runs
    .map(({ letter, length }) => {
      if (length === 1) return `${letter}(?:${letter}${letter})?`;
      if (length === 2) return `${letter}${letter}${letter}?`;
      return letter.repeat(3);
    })
    .join("");
}

type FoldedWordLists = {
  readonly inside: readonly RegExp[];
  readonly words: readonly RegExp[];
  readonly nativeInside: readonly string[];
  readonly nativeWords: readonly string[];
};

const foldedListsOf = (lists: NameWordLists): FoldedWordLists => ({
  inside: lists.inside.map((entry) => new RegExp(stretchableSource(plainOf(entry)), "u")),
  words: lists.words.map((entry) => new RegExp(`^${stretchableSource(plainOf(entry))}$`, "u")),
  nativeInside: lists.nativeInside.map(nativeOf),
  nativeWords: lists.nativeWords.map(nativeOf),
});

function containsListedWord(name: string, listed: FoldedWordLists): boolean {
  const plain = plainOf(name);
  const letters = spellingsOf(plain).map((text) => cappedRuns(text.replace(/\P{L}+/gu, "")));
  const readings = readingsOf(name);
  const words = readings
    .flatMap((text) => [text, text.replace(HUMP, " ")])
    .map(plainOf)
    .flatMap((text) => [text, ...spellingsOf(text)])
    .flatMap((text) => {
      const tokens = text.split(/\P{L}+/u);
      return [...tokens, ...spelledOutOf(tokens)];
    })
    .map(cappedRuns);
  const nativeLetters = nativeOf(name).replace(/[^\p{L}\p{M}]+/gu, "");
  const nativeWords = readings.flatMap((text) => nativeOf(text).split(/[^\p{L}\p{M}]+/u));
  return (
    listed.inside.some((part) => letters.some((text) => part.test(text))) ||
    listed.words.some((word) => words.some((text) => word.test(text))) ||
    listed.nativeInside.some((part) => nativeLetters.includes(part)) ||
    listed.nativeWords.some((word) => nativeWords.includes(word))
  );
}

// Separators and foreign prefixes are removed as in `containsListedWord`, but nothing is folded: the
// name is not normalized, so an accented or foreign letter stays the letter it is.
const literalOf = (word: string): string => word.normalize("NFC").toLowerCase();

const literalListsOf = (lists: NameWordLists): NameWordLists => ({
  inside: lists.inside.map(literalOf),
  words: lists.words.map(literalOf),
  nativeInside: lists.nativeInside.map(literalOf),
  nativeWords: lists.nativeWords.map(literalOf),
});

function containsLiteralWord(name: string, listed: NameWordLists): boolean {
  const lower = name.toLowerCase();
  const letters = spellingsOf(lower).map((text) => text.replace(/\P{L}+/gu, ""));
  const readings = readingsOf(lower);
  const words = readings
    .flatMap((text) => [text, ...spellingsOf(text)])
    .flatMap((text) => text.split(/\P{L}+/u));
  const nativeLetters = lower.normalize("NFC").replace(/[^\p{L}\p{M}]+/gu, "");
  const nativeWords = readings.flatMap((text) => text.normalize("NFC").split(/[^\p{L}\p{M}]+/u));
  return (
    listed.inside.some((part) => letters.some((text) => text.includes(part))) ||
    listed.words.some((word) => words.includes(word)) ||
    listed.nativeInside.some((part) => nativeLetters.includes(part)) ||
    listed.nativeWords.some((word) => nativeWords.includes(word))
  );
}

// Names are compared letter by letter: an entry with a digit, space or hyphen never matches, and an
// empty one in `inside` or `nativeInside` matches every name.
const isMatchable = (entry: string): boolean => /^\p{L}+$/u.test(plainOf(entry));
const isNativeMatchable = (entry: string): boolean => /^[\p{L}\p{M}]+$/u.test(nativeOf(entry));

const unmatchableOf = (lists: NameWordLists): string[] => [
  ...[...lists.inside, ...lists.words].filter((entry) => !isMatchable(entry)),
  ...[...lists.nativeInside, ...lists.nativeWords].filter((entry) => !isNativeMatchable(entry)),
];

function withExtras(base: NameWordLists, extra: Partial<NameWordLists> = {}): NameWordLists {
  return {
    inside: [...base.inside, ...(extra.inside ?? [])],
    words: [...base.words, ...(extra.words ?? [])],
    nativeInside: [...base.nativeInside, ...(extra.nativeInside ?? [])],
    nativeWords: [...base.nativeWords, ...(extra.nativeWords ?? [])],
  };
}

// Not Intl.Segmenter: React Native's engine lacks it, and app and server have to count alike.
// Flags, then a code point with what attaches to it: marks, skin tones, tags and joined emoji.
const CHARACTER =
  /[\u{1f1e6}-\u{1f1ff}]{2}|[\s\S](?:\p{M}|\u200c|\u200d\P{L}?|[\u{1f3fb}-\u{1f3ff}]|[\u{e0020}-\u{e007f}])*/gu;

const charactersOf = (text: string): string[] => text.match(CHARACTER) ?? [];
const codePointsOf = (text: string): number => [...text].length;

/** Create it once and use it in the app and on the server; it needs no server package. */
export function createNameRules(options: NameRulesOptions): NameRules {
  const { minLength, maxLength, alphabets = DEFAULT_NAME_ALPHABETS } = options;
  const isWhole = Number.isSafeInteger(minLength) && Number.isSafeInteger(maxLength);
  if (!isWhole || minLength < 1 || maxLength < minLength) {
    throw new Error(
      `name rules: minLength ${minLength} and maxLength ${maxLength} must be whole numbers with 1 <= minLength <= maxLength`,
    );
  }
  const { maxCodePoints = maxLength * 4, allowedCharacters } = options;
  if (!Number.isSafeInteger(maxCodePoints) || maxCodePoints < maxLength) {
    throw new Error(
      `name rules: maxCodePoints ${maxCodePoints} must be a whole number of at least maxLength ${maxLength}`,
    );
  }
  const lists = withExtras(options.lists ?? DEFAULT_NAME_WORD_LISTS, options.extraLists);
  const unmatchable = unmatchableOf(lists);
  if (unmatchable.length > 0) {
    throw new Error(
      `name rules: list entries must consist of letters only (native lists may also hold combining marks), not ${JSON.stringify(unmatchable)}`,
    );
  }
  const given: StoredNameWordLists = options.storedLists ?? lists;
  const unusableStoredEntries = unmatchableOf(given);
  const storedLists: StoredNameWordLists = {
    ...given,
    inside: given.inside.filter(isMatchable),
    words: given.words.filter(isMatchable),
    nativeInside: given.nativeInside.filter(isNativeMatchable),
    nativeWords: given.nativeWords.filter(isNativeMatchable),
  };
  const listed = foldedListsOf(lists);
  let containsStoredWord: (name: string) => boolean;
  if (storedLists.matching === "literal") {
    const literal = literalListsOf(storedLists);
    containsStoredWord = (name) => containsLiteralWord(name, literal);
  } else {
    const folded = foldedListsOf(storedLists);
    containsStoredWord = (name) => containsListedWord(name, folded);
  }
  const outsiders = outsidersOf(alphabets);
  const allowed =
    allowedCharacters === undefined ? null : new RegExp(`^[${allowedCharacters}]*$`, "u");

  const isAllowedText = (text: string): boolean => allowed?.test(text) ?? true;

  // No regular expression runs over longer input; it stays as sent and is refused as too long.
  // The room above the stored length is for spaces that cleaning removes.
  const maxInputUnits = maxCodePoints * 8;
  const cleanInput = (input: string): string =>
    input.length > maxInputUnits ? input : cleanName(input);
  const composed = (input: string): string =>
    input.length > maxInputUnits ? input : input.normalize("NFC");

  const isLongEnough = (name: string): boolean =>
    visibleOf(name) !== "" && codePointsOf(name) >= minLength;

  function lengthProblemOf(name: string): NameProblem | null {
    // the minimum counts the cleaned name; the maximum everything that would be
    // stored, or spaces and invisible characters would make a stored name unbounded
    // more UTF-16 units than maxCodePoints can ever need: refused before anything walks the text
    if (name.length > maxCodePoints * 2) return NameProblems.tooLong;
    if (!isLongEnough(cleanName(name))) return NameProblems.tooShort;
    const characters = charactersOf(name);
    const isTooLong = characters.length > maxLength || codePointsOf(name) > maxCodePoints;
    return isTooLong ? NameProblems.tooLong : null;
  }

  function problemOf(name: string): NameProblem | null {
    const lengthProblem = lengthProblemOf(name);
    if (lengthProblem !== null) return lengthProblem;
    const isRefused =
      !isAllowedText(name) ||
      hasHidden(name) ||
      LEADING_MARK.test(name) ||
      nameKeyOf(name) === "" ||
      !usesOneAlphabet(name, outsiders) ||
      containsListedWord(name, listed);
    return isRefused ? NameProblems.notAllowed : null;
  }

  function check(input: string): NameCheck {
    const name = cleanInput(input);
    const problem = problemOf(name);
    return problem === null
      ? { isAllowed: true, name, key: nameKeyOf(name) }
      : { isAllowed: false, problem };
  }

  const judged = (text: z.ZodString, find: (name: string) => NameProblem | null) =>
    text.superRefine((name, context) => {
      const problem = find(name);
      if (problem !== null) context.addIssue({ code: "custom", message: problem });
    });

  function clip(input: string): string {
    // as `cleanName`, but a space or joiner being typed at the end stays
    const typed = withoutHidden(collapseSpaces(input.slice(0, maxInputUnits)))
      .normalize("NFC")
      .replace(/^[\p{M} ]+/u, "");
    let kept = "";
    let count = 0;
    for (const character of charactersOf(typed).filter(isAllowedText)) {
      count += 1;
      if (count > maxLength || codePointsOf(kept + character) > maxCodePoints) break;
      kept += character;
    }
    return kept;
  }

  return {
    minLength,
    maxLength,
    maxCodePoints,
    maxStoredLength: maxCodePoints * 2,
    check,
    schema: judged(z.string().overwrite(cleanInput), problemOf),
    lengthSchema: judged(z.string().overwrite(composed), lengthProblemOf),
    clip,
    isShowable: (storedName) =>
      storedName.length <= maxInputUnits && !containsStoredWord(storedName),
    keyOf: (name) => nameKeyOf(name.slice(0, maxInputUnits)),
    unusableStoredEntries,
  };
}
