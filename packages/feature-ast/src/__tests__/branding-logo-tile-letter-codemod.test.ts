import { describe, expect, it } from "bun:test";
import { transformBrandingLogoTileLetterSource as transform } from "../scripts/codemod/branding-logo-tile-letter.ts";

describe("branding-logo-tile-letter codemod", () => {
  it.each([
    ['const a = <BrandingLogoTile letter="K" />;', "const a = <BrandingLogoTile />;"],
    ['const a = <BrandingLogoTile letter={"K"} />;', "const a = <BrandingLogoTile />;"],
    ["const a = <BrandingLogoTile\n  letter={x}\n/>;", "const a = <BrandingLogoTile\n/>;"],
  ])("drops the attribute from %s", (source, expected) => {
    const result = transform(source);
    expect(result.output).toBe(expected);
    expect(result.rewrites).toHaveLength(1);
    expect(transform(result.output).rewrites).toEqual([]);
  });

  it("leaves a letter prop of another component alone", () => {
    const source = '// BrandingLogoTile\nconst a = <Tile letter="K" />;';
    expect(transform(source)).toEqual({ output: source, rewrites: [], manual: [] });
  });

  it("reports spread props instead of guessing", () => {
    const source = "const a = <BrandingLogoTile {...props} />;";
    const result = transform(source);
    expect(result.output).toBe(source);
    expect(result.manual).toHaveLength(1);
  });
});
