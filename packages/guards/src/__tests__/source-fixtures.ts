import { afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Project } from "ts-morph";

export function memoryProject(files: Record<string, string>): Project {
  const project = new Project({ skipAddingFilesFromTsConfig: true, useInMemoryFileSystem: true });
  for (const [path, source] of Object.entries(files)) project.createSourceFile(path, source);
  return project;
}

export function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [relPath, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, relPath)), { recursive: true });
    writeFileSync(join(dir, relPath), content);
  }
}

// Returns a temp-dir factory; every directory it created is removed after the test.
export function useTempDirs(): (prefix: string, files?: Record<string, string>) => string {
  const created: string[] = [];
  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  return (prefix, files = {}) => {
    // realpath: macOS resolves TMPDIR through /var -> /private/var, scanners report real paths.
    const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
    created.push(dir);
    writeFiles(dir, files);
    return dir;
  };
}
