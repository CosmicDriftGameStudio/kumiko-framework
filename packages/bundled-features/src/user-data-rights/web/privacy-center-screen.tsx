import { postWithDownload } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { ExportSectionBody } from "./export-section-body.tsx";

export { formatDate } from "./export-section-body.tsx";

// Export section (Art. 20), the one part of the privacy-center screen that stays custom. Registered
// as an EditExtensionSection component (see client-plugin.tsx); the screen supplies the Section
// chrome. Download runs through the dispatcher (which supplies X-CSRF-Token), then the browser
// navigates to the signed URL.
export function ExportSection(): ReactNode {
  return <ExportSectionBody startDownload={postWithDownload} />;
}
