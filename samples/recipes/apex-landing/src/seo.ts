// #region seo
import { createSeoFeature } from "@cosmicdrift/kumiko-bundled-features/seo";

export const seoFeature = createSeoFeature({
  sitemapEntries: (host) => [{ loc: `https://${host}/` }],
  robotsPolicy: (host) => ({ allow: true, sitemapUrl: `https://${host}/sitemap.xml` }),
  // With legal-pages mounted, add: includeLegalPages: true
  // With managed-pages mounted, add: managedPages: { resolveApexTenant }
});
// #endregion seo
