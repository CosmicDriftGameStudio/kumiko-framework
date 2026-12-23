/** How a boot error names the place it is about: `[Feature billing] Screen "invoice-list"`. */
export function featurePlace(featureName: string): string {
  return `[Feature ${featureName}]`;
}

export function screenPlace(featureName: string, screenId: string): string {
  return `${featurePlace(featureName)} Screen "${screenId}"`;
}
