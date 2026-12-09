/** One or two capital letters like Contacts draws them: first and last word of a name. */
export function initialsOf(title: string): string {
  const words = title.split(/\s+/).filter((word) => word !== "");
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return "";
  const letters = words.length === 1 ? [first] : [first, last];
  return letters.map((word) => Array.from(word)[0]?.toUpperCase() ?? "").join("");
}
