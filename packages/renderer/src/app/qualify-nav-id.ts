// Dependency-free like qualify-screen-id.ts. An already qualified id (`<feature>:nav:<id>`,
// as reparented and cross-feature parents carry it) is returned unchanged.
export function qualifyNavId(featureName: string, navId: string): string {
  return navId.includes(":nav:") ? navId : `${featureName}:nav:${navId}`;
}
