// Bun loader imports (`with { type: "text" | "file" }`) resolve to a string at runtime.
declare module "*.md" {
  const content: string;
  export default content;
}
declare module "*.woff" {
  const filePath: string;
  export default filePath;
}
declare module "*.woff2" {
  const filePath: string;
  export default filePath;
}
declare module "*.ttf" {
  const filePath: string;
  export default filePath;
}
declare module "*.otf" {
  const filePath: string;
  export default filePath;
}
declare module "*.png" {
  const filePath: string;
  export default filePath;
}
