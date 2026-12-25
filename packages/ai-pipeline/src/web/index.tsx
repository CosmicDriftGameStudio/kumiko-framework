// @runtime client
// ai-pipeline web barrel — the consuming app imports `PolicyEditorScreen`
// and registers it via `r.screen({ type: "custom", renderer: { react: {
// __component: "PolicyEditorScreen" } } })` (see policy-editor-screen.tsx
// header for the full pattern + rationale).

export { PolicyEditorScreen } from "./policy-editor-screen.tsx";
