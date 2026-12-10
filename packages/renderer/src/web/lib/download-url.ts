export function downloadUrlAsFile(fileName: string, url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  // Browsers ignore `download` on a foreign origin and navigate the tab instead.
  if (new URL(anchor.href).origin !== window.location.origin) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
