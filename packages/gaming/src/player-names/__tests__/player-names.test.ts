import { describe, expect, test } from "bun:test";
import {
  createNameRules,
  DEFAULT_NAME_WORD_LISTS,
  type NameRulesOptions,
  nameKeyOf,
} from "../index.ts";
import { CRUDE, CRUDE_NATIVE, FINE, FINE_NATIVE, SCRIPT_NAMES } from "./name-samples.ts";

const rulesOf = (options: Partial<NameRulesOptions> = {}) =>
  createNameRules({ minLength: 1, maxLength: 80, ...options });
const isNameAllowed = (name: string, options?: Partial<NameRulesOptions>) =>
  rulesOf(options).check(name).isAllowed;
const isStoredNameShowable = (name: string, options?: Partial<NameRulesOptions>) =>
  rulesOf(options).isShowable(name);

const refused = (names: readonly string[]) => names.filter((name) => !isNameAllowed(name));
const allowed = (names: readonly string[]) => names.filter((name) => isNameAllowed(name));

describe("isNameAllowed", () => {
  test("harmless names stay allowed, also when they contain a short listed word", () => {
    expect(refused(FINE)).toEqual([]);
  });

  test("listed words are refused, also spelled with digits", () => {
    expect(allowed(CRUDE)).toEqual([]);
  });

  for (const [language, names] of Object.entries(FINE_NATIVE))
    test(`harmless ${language} names stay allowed`, () => {
      expect(refused(names)).toEqual([]);
    });
  for (const [language, names] of Object.entries(CRUDE_NATIVE))
    test(`crude ${language} words are refused`, () => {
      expect(allowed(names)).toEqual([]);
    });

  test("refuses letters of a second alphabet unless the game opens the alphabets", () => {
    expect(isNameAllowed("Аnna")).toBe(false);
    expect(isNameAllowed("Аnna", { alphabets: ["\\p{L}"] })).toBe(true);
    expect(isNameAllowed("太郎Admin")).toBe(false);
  });

  test("Latin mixes with one East Asian writing system", () => {
    expect(refused(["Tanaka太郎", "김Min", "ミナトKen", "さくら花子", "Ｍａｘ大"])).toEqual([]);
    expect(allowed(["김太郎", "Min김ミナ", "Тanaka太郎", "Ελ김", "太郎Саша"])).toEqual([]);
  });

  test("writing systems beside Latin are allowed, also mixed with it", () => {
    expect(refused(SCRIPT_NAMES)).toEqual([]);
    expect(refused(SCRIPT_NAMES.map((name) => `${name}Tom`))).toEqual([]);
    expect(allowed(["หมีराम", "ខ្មែរລາວ"])).toEqual([]);
  });

  test("Greek, Cyrillic, Georgian and Armenian names are allowed, unmixed", () => {
    expect(refused(["Ελένη", "Сергей", "გიორგი", "Արամ"])).toEqual([]);
    expect(allowed(["Sаm", "Annaο", "Annaგ", "Annaօ", "Արամגל", "Արամგ"])).toEqual([]);
  });

  test.each(["adminก", "supportক", "Naziก", "Shitខ", "กadmin", "4dminລ"])(
    "a foreign letter glued to a listed word does not hide it: %s",
    (name) => {
      const extraLists = { words: ["support"] };
      expect(isNameAllowed(name, { extraLists })).toBe(false);
      for (const matching of ["folded", "literal"] as const) {
        const storedLists = {
          ...DEFAULT_NAME_WORD_LISTS,
          words: ["admin", "support", "nazi", "shit"],
          matching,
        };
        const rules = createNameRules({ minLength: 2, maxLength: 24, storedLists });
        expect(rules.isShowable(name)).toBe(false);
      }
    },
  );

  test.each([
    "Zephyrဝ",
    "Zephyrഠ",
    "Zephyrଠ",
    "Zephyrס",
    "Zephyrه",
    "Zephyr๐",
    "Zephyഠ",
    "Mഠderatഠr",
  ])("a foreign look-alike does not imitate a listed word: %s", (name) => {
    expect(isNameAllowed(name, { extraLists: { inside: ["zephyro", "zephyo"] } })).toBe(false);
  });

  test("a game adds words or replaces the lists", () => {
    expect(isNameAllowed("Acme Team", { extraLists: { inside: ["acme"] } })).toBe(false);
    const lists = { inside: [], words: ["anna"], nativeInside: [], nativeWords: [] };
    expect(isNameAllowed("Anna", { lists })).toBe(false);
    expect(isNameAllowed("Admin", { lists })).toBe(true);
  });

  test("refuses bidi controls and names without anything visible", () => {
    expect(isNameAllowed("Anna\u202e")).toBe(false);
    expect(isNameAllowed("\u200b\u200d")).toBe(false);
    expect(isNameAllowed("   ")).toBe(false);
    expect(isNameAllowed("\u3000\u3000\u3000")).toBe(false);
    expect(isNameAllowed("می\u200cشود")).toBe(true);
  });

  test("limits the length in characters", () => {
    expect(isNameAllowed("𠮷".repeat(24), { maxLength: 24 })).toBe(true);
    expect(isNameAllowed("字".repeat(25), { maxLength: 24 })).toBe(false);
    expect(isNameAllowed("Al", { minLength: 3 })).toBe(false);
    expect(isNameAllowed("Al\u200b", { minLength: 3 })).toBe(false);
  });
});

describe("createNameRules", () => {
  const rules = createNameRules({ minLength: 3, maxLength: 5 });

  test("cannot be created without sensible lengths", () => {
    // @ts-expect-error both lengths are required
    expect(() => createNameRules({ minLength: 3 })).toThrow("maxLength");
    for (const [minLength, maxLength] of [
      [0, 5],
      [4, 3],
      [1.5, 5],
    ] as const) {
      expect(() => createNameRules({ minLength, maxLength })).toThrow("name rules");
    }
  });

  test("oversized input is refused as too long, trailing joiners go", () => {
    const joiners = "\u200d".repeat(200_000);
    expect(rules.check(`${joiners}a`)).toEqual({ isAllowed: false, problem: "too-long" });
    expect(rules.lengthSchema.safeParse(" ".repeat(200_000)).error?.issues[0]?.message).toBe(
      "too-long",
    );
    expect(rules.schema.parse(`Zoë\u200d\u200c`)).toBe("Zoë");
  });

  test("check, schema and clip agree on one length and on what gets stored", () => {
    expect(rules.check("  Zoë   B ")).toEqual({ isAllowed: true, name: "Zoë B", key: "zoë b" });
    expect(rules.schema.parse("  Zoë   B ")).toBe("Zoë B");
    expect(rules.check(" Al ")).toEqual({ isAllowed: false, problem: "too-short" });
    expect(rules.check("Anneke")).toEqual({ isAllowed: false, problem: "too-long" });
    expect(rules.check("Аnna")).toEqual({ isAllowed: false, problem: "not-allowed" });
    expect(rules.schema.safeParse("Anneke").error?.issues[0]?.message).toBe("too-long");
    expect(rules.clip("𠮷".repeat(9))).toBe("𠮷".repeat(5));
    expect(rules.check(rules.clip("𠮷".repeat(9))).isAllowed).toBe(true);
    expect(rules.maxStoredLength).toBe(40);
  });

  test("the key is the same for spellings that look the same", () => {
    expect(rules.keyOf(" AN  NA ")).toBe(rules.keyOf("an na"));
    expect(rules.keyOf("Аnna")).toBe(rules.keyOf("anna"));
  });
});

describe("list entries that could never match", () => {
  test("are refused where the game writes them", () => {
    expect(() => rulesOf({ extraLists: { words: ["studio54"] } })).toThrow("studio54");
    expect(() => rulesOf({ extraLists: { inside: [""] } })).toThrow("letters only");
    expect(() => rulesOf({ extraLists: { nativeInside: ["  "] } })).toThrow("letters only");
  });

  test("are left out of stored lists and reported, so an empty one hides no name", () => {
    const storedLists = {
      inside: ["", "kraken"],
      words: ["studio54"],
      nativeInside: [" "],
      nativeWords: [""],
    };
    const rules = rulesOf({ storedLists });
    expect(rules.unusableStoredEntries).toEqual(["", "studio54", " ", ""]);
    expect(["Ada", "Kraken7"].map(rules.isShowable)).toEqual([true, false]);
  });
});

describe("isStoredNameShowable", () => {
  test("a name far above the length limit is not shown, and its key is cut", () => {
    const rules = rulesOf({ maxLength: 10 });
    const overlong = "a".repeat(rules.maxCodePoints * 8 + 1);
    expect(rules.isShowable(overlong)).toBe(false);
    expect(rules.keyOf(overlong)).toBe("a".repeat(rules.maxCodePoints * 8));
  });

  test("keeps an old name that new names would be refused for", () => {
    for (const name of ["Zeus Зевс", "A", "x".repeat(80), "Anna\u202e"]) {
      expect(isStoredNameShowable(name)).toBe(true);
    }
    expect(isNameAllowed("Zeus Зевс")).toBe(false);
  });

  test("hides listed words, also written with look-alikes", () => {
    expect(CRUDE.filter((name) => isStoredNameShowable(name))).toEqual([]);
    expect(isStoredNameShowable("Рuta")).toBe(false);
    expect(isStoredNameShowable("Acme Team", { extraLists: { inside: ["acme"] } })).toBe(false);
  });
});

describe("nameKeyOf", () => {
  test("gives look-alike names the same key", () => {
    expect(nameKeyOf("АNNА")).toBe(nameKeyOf("anna"));
    expect(nameKeyOf("Ａnna")).toBe(nameKeyOf("Anna"));
    expect(nameKeyOf("Anna")).not.toBe(nameKeyOf("Anne"));
  });

  test("ignores invisible characters", () => {
    expect(nameKeyOf("Zeus\u200b")).toBe(nameKeyOf("Zeus"));
    expect(nameKeyOf("Rene\u200b\u0301")).toBe(nameKeyOf("René"));
  });
});

describe("stored names, allowed characters and counting", () => {
  const family = "👨\u200d👩\u200d👧";

  test("a stored name may pass a milder list than a new one", () => {
    const storedLists = { inside: [], words: [], nativeInside: [], nativeWords: [] };
    const names = createNameRules({ minLength: 1, maxLength: 24, storedLists });
    expect(names.check("Admin")).toMatchObject({ isAllowed: false });
    expect(names.isShowable("Admin")).toBe(true);
  });

  test("allowed characters apply to check, schema and clip", () => {
    const names = createNameRules({
      minLength: 1,
      maxLength: 24,
      allowedCharacters: "\\p{L}\\p{M} ",
    });
    expect(names.check("Anna Lee")).toMatchObject({ isAllowed: true });
    expect(names.check("Anna_Lee")).toEqual({ isAllowed: false, problem: "not-allowed" });
    expect(names.schema.safeParse("Anna_Lee").success).toBe(false);
    expect(names.lengthSchema.safeParse("Anna_Lee").success).toBe(true);
    expect(names.clip("Anna_ Lee!")).toBe("Anna Lee");
    expect(names.clip("Anna ")).toBe("Anna ");
  });

  test("check, schema and clip count a composed character as one and never cut it", () => {
    const names = createNameRules({ minLength: 2, maxLength: 3 });
    const characters = ["e\u0301", family, "👍🏽", "🇩🇪"];
    for (const character of characters) {
      const three = `ab${character}`;
      expect(names.clip(`${three}cd`)).toBe(three.normalize("NFC"));
      expect(names.lengthSchema.safeParse(three).success).toBe(true);
      expect(names.lengthSchema.safeParse(`${three}c`).success).toBe(false);
      expect(names.check(`${three}c`)).toEqual({ isAllowed: false, problem: "too-long" });
    }
    // one character, but long enough by code points
    expect(names.check(family).isAllowed).toBe(true);
  });

  test("the code points of a name stay bounded", () => {
    const names = createNameRules({ minLength: 1, maxLength: 8, maxCodePoints: 8 });
    expect(names.lengthSchema.safeParse(`abcd${family}`).success).toBe(false);
    expect(names.clip(`abcd${family}`)).toBe("abcd");
    expect(createNameRules({ minLength: 1, maxLength: 8 }).maxStoredLength).toBe(64);
    expect(() => createNameRules({ minLength: 1, maxLength: 8, maxCodePoints: 7 })).toThrow();
  });
});

describe("invisible characters and leading marks", () => {
  const names = createNameRules({ minLength: 1, maxLength: 24 });
  const open = createNameRules({ minLength: 1, maxLength: 24, allowedCharacters: "\\s\\S" });
  const refusal = { isAllowed: false, problem: "not-allowed" } as const;

  test.each([
    ["zero width space", "An\u200bna"],
    ["control character", "An\u0007na"],
    ["format character", "An\u00adna"],
    ["joiner between Latin letters", "An\u200dna"],
    ["invisible filler", "An\u3164na"],
    ["blank braille", "An\u2800na"],
    ["stray variation selector", "An\ufe0fna"],
  ])("refuses a %s whatever the allowed characters, and clip drops it", (_, name) => {
    for (const rules of [names, open]) {
      expect(rules.check(name)).toEqual(refusal);
      expect(rules.schema.safeParse(name).success).toBe(false);
      expect(rules.clip(name)).toBe("Anna");
    }
  });

  test("refuses a leading combining mark, and clip drops it", () => {
    for (const rules of [names, open]) {
      expect(rules.check(" \u0301Anna")).toEqual(refusal);
      expect(rules.schema.safeParse("\u0301Anna").success).toBe(false);
      expect(rules.clip("\u0301Anna")).toBe("Anna");
    }
  });

  test("special spaces become plain ones", () => {
    expect(names.check("An\u00a0\u3000na")).toMatchObject({ name: "An na" });
    expect(names.clip("An\u2003na")).toBe("An na");
  });

  test("keeps the invisible characters that shape emoji and joined scripts", () => {
    const shaped = [
      "\u0645\u06cc\u200c\u0634\u0648\u062f",
      "\u0915\u094d\u200d\u0937",
      "\u0645\u064f\u200c\u0634",
      "A \u{1f468}\u200d\u{1f469}",
      "A \u{1f3f3}\ufe0f\u200d\u{1f308}",
      "A \u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
    ];
    for (const name of shaped) {
      expect(names.check(name)).toMatchObject({ isAllowed: true, name });
      expect(names.clip(name)).toBe(name);
    }
  });

  test("a joiner being typed stays in the field and is not stored", () => {
    const typed = "\u0645\u06cc\u200c";
    expect(names.clip(typed)).toBe(typed);
    expect(names.check(typed)).toMatchObject({ name: "\u0645\u06cc" });
  });
});

describe("names that existing players already have", () => {
  test("minLength counts code points, so a code point rule's names stay accepted", () => {
    const names = createNameRules({ minLength: 3, maxLength: 14 });
    for (const name of ["\u0e2b\u0e21\u0e35", "\u{1f1e9}\u{1f1ea}a"]) {
      expect(names.check(name)).toMatchObject({ isAllowed: true, name });
      expect(names.lengthSchema.safeParse(name).success).toBe(true);
    }
    expect(names.check("ab")).toEqual({ isAllowed: false, problem: "too-short" });
    expect(names.check("ab ")).toEqual({ isAllowed: false, problem: "too-short" });
    expect(names.lengthSchema.safeParse("\u200b\u200b\u200b").success).toBe(false);
  });

  test("lengthSchema returns the NFC form it counts and changes nothing else", () => {
    const names = createNameRules({ minLength: 2, maxLength: 12 });
    for (const stored of ["Anna  Lee", " Anna ", "Zo\u00eb"]) {
      expect(names.lengthSchema.parse(stored)).toBe(stored);
    }
    expect(names.lengthSchema.parse("Zoe\u0308")).toBe("Zo\u00eb");
    expect(names.lengthSchema.safeParse("a    ").success).toBe(false);
    expect(names.lengthSchema.safeParse(`ab${" ".repeat(11)}`).success).toBe(false);
  });

  test("a decomposed name within the maximum is not refused as too long", () => {
    const names = createNameRules({ minLength: 2, maxLength: 2, maxCodePoints: 2 });
    for (const composed of ["\ubbfc\uc900", "\u00e9\u00e9"]) {
      const decomposed = composed.normalize("NFD");
      expect(names.lengthSchema.safeParse(decomposed).data).toBe(composed);
      expect(names.schema.safeParse(decomposed).data).toBe(composed);
    }
  });

  test("stored names can be compared literally instead of folded", () => {
    const lists = { inside: ["admin"], words: ["puta"], nativeInside: [], nativeWords: [] };
    const folded = createNameRules({ minLength: 1, maxLength: 24, storedLists: lists });
    const literal = createNameRules({
      minLength: 1,
      maxLength: 24,
      storedLists: { ...lists, matching: "literal" },
    });
    for (const name of ["Put\u00e1", "\u0410dmin"]) {
      expect(folded.isShowable(name)).toBe(false);
      expect(literal.isShowable(name)).toBe(true);
    }
    for (const name of ["Put4", "4dmin", "Sup3rAdm1n"]) {
      expect(folded.isShowable(name)).toBe(false);
      expect(literal.isShowable(name)).toBe(false);
    }
    expect(literal.isShowable("La PUTA")).toBe(false);
    expect(literal.isShowable("SuperAdmin")).toBe(false);
  });

  test("literal comparison still sees through separators and CJK prefixes", () => {
    const lists = {
      inside: ["fuck", "hitler"],
      words: ["admin"],
      nativeInside: [],
      nativeWords: [],
    };
    const literal = createNameRules({
      minLength: 1,
      maxLength: 24,
      storedLists: { ...lists, matching: "literal" },
    });
    const hidden = [
      "f.u.c.k",
      "h i t l e r",
      "H-itler",
      "太郎Admin",
      "ミナトadmin",
      "ad min admin",
    ];
    expect(hidden.filter((name) => literal.isShowable(name))).toEqual([]);
    const shown = ["F\u00fcck", "f\u0443ck", "Badminton", "a.d.m.i.n", "\u00c1dmin"];
    expect(shown.filter((name) => !literal.isShowable(name))).toEqual([]);
  });
});

// Sized so that a backtracking or quadratic pattern runs for minutes and hits the test timeout.
describe("input a client controls", () => {
  test("marks that are also non-letters do not make the alphabet check backtrack", () => {
    const rules = createNameRules({
      minLength: 1,
      maxLength: 24,
      alphabets: Array.from({ length: 300 }, () => "\\p{Script=Devanagari}"),
    });
    const name = `\u0915${"\u093c".repeat(40)}a`;
    expect(rules.check(name)).toEqual({ isAllowed: false, problem: "not-allowed" });
  });

  test("a long run of flag tags is judged in one pass", () => {
    const rules = createNameRules({ minLength: 1, maxLength: 500_000 });
    const open = `\u{1f3f4}${"\u{e0061}".repeat(400_000)}`;
    expect(rules.check(open)).toEqual({ isAllowed: false, problem: "not-allowed" });
    expect(rules.check(`${open}\u{e007f}`).isAllowed).toBe(true);
    expect(rules.clip(open)).toBe("\u{1f3f4}");
  });

  test("input far above the stored length is refused before it is cleaned", () => {
    const rules = createNameRules({ minLength: 1, maxLength: 10 });
    const padded = `${" ".repeat(10_000)}bob`;
    expect(rules.check(padded)).toEqual({ isAllowed: false, problem: "too-long" });
    expect(rules.schema.safeParse(padded).success).toBe(false);
    expect(rules.clip(padded)).toBe("");
    expect(rules.check(`   bob   `)).toMatchObject({ isAllowed: true, name: "bob" });
  });
});

describe("disguised spellings", () => {
  test.each(["fuuuck", "shiiit", "Fuuuuuuck", "niiigggger", "f u u u c k", "Shiiit King"])(
    "a stretched listed word is refused: %s",
    (name) => {
      expect(isNameAllowed(name)).toBe(false);
    },
  );

  // "fuuck" stays allowed because doubled letters are ordinary in names; only three in a row count
  // as stretching.
  test.each(["Hoooligan", "Coool", "Aaaron", "Shiiitake", "Essex", "Annnna", "fuuck"])(
    "stays allowed: %s",
    (name) => {
      expect(isNameAllowed(name)).toBe(true);
    },
  );

  test.each(["8itch", "ni99er", "Ni9ger", "8lyat", "fu9ck", "Fuck89"])(
    "8 and 9 can stand for b and g, or separate letters as before: %s",
    (name) => {
      expect(isNameAllowed(name)).toBe(false);
    },
  );

  test.each(["Agent89", "Player98", "Max1989", "8ball", "Gamer99"])("stays allowed: %s", (name) => {
    expect(isNameAllowed(name)).toBe(true);
  });

  test.each([
    "s_h_i_t",
    "S.h.1.t",
    "a d m i n",
    "xx s h i t",
    "ShitKing",
    "shit_king",
    "Shit42",
    "Sh1tKing",
    "SHITKing",
    "KingShit",
    "太郎ShitKing",
  ])("a short listed word spelled out or set off as a word is refused: %s", (name) => {
    expect(isNameAllowed(name)).toBe(false);
  });

  // "shitking" and "Shitking" stay allowed because without a visible boundary they cannot be told
  // apart from Shitake or Matsushita.
  test.each([
    "Shitake",
    "Shiitake",
    "Matsushita",
    "MatsuShita",
    "Essex",
    "EssexBoy",
    "Wickham",
    "ScunthorpeFC",
    "J.R.R. Tolkien",
    "shitking",
    "Shitking",
  ])("stays allowed: %s", (name) => {
    expect(isNameAllowed(name)).toBe(true);
  });

  test.each([
    "Wichser",
    "W1chs3r",
    "Wixxer",
    "Wixer",
    "Fick dich",
    "FickDich",
    "Ficker",
    "Arschficker",
    "Mutterficker",
    "Arsch",
    "Arschgeige",
    "Schlampe",
    "Hure",
    "Nutte",
    "Missgeburt",
    "Mißgeburt",
    "Schwuchtel",
    "Schwanzlutscher",
    "Drecksau",
    "Spast",
    "Spasti",
    "Scheiße",
    "Scheisse",
    "Neger",
    "Kanake",
    "Bastard",
    "Sieg Heil",
  ])("a German insult is refused: %s", (name) => {
    expect(isNameAllowed(name)).toBe(false);
  });

  // Surnames and words that contain an insult, so those entries only count as a word of their own.
  test.each([
    "Fickert",
    "Fickenscher",
    "Marschner",
    "Hurel",
    "Nutter",
    "Schlamperl",
    "Spastowski",
    "Negerin",
    "Scheisser",
    "Wichmann",
    "Arschavin",
  ])("stays allowed: %s", (name) => {
    expect(isNameAllowed(name)).toBe(true);
  });
});
