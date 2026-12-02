// The tab strip above already names the first section, so the section repeats nothing (`recordSections.omitFirstTitle`).
export function omitsFirstSectionTitle(
  props: { readonly recordSections?: { readonly omitFirstTitle?: true } | undefined },
  sectionIndex: number,
): boolean {
  return sectionIndex === 0 && props.recordSections?.omitFirstTitle === true;
}
