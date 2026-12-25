// ai-extract barrel — public surface for consumers.
// Import path: `@cosmicdrift/kumiko-ai-tasks/extract`.

export {
  AI_EXTRACT,
  aiExtractFeature,
  EXTRACT_DOCUMENT_MAX_BYTES,
  EXTRACT_SYSTEM_PROMPT_CONFIG,
} from "./feature.ts";
export {
  buildExtractTool,
  EXTRACT_SYSTEM_DEFAULT,
  EXTRACT_TOOL_NAME,
  type ExtractDocument,
  type ExtractInput,
  type ExtractResult,
  extractStructured,
  type TokenUsage,
  triageExtractResponse,
} from "./handler.ts";
