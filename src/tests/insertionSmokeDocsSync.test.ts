import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { INSERTION_SMOKE_LOG_PREFIXES } from "../../scripts/extract-insertion-smoke-logs.js";

function readDoc(relativePath: string) {
  return readFileSync(resolve(relativePath), "utf8");
}

describe("insertion smoke docs sync", () => {
  const command = "npm run insertion-smoke:extract";
  const windowsInsertCommand = "npm run check:windows-insert";

  it("keeps the smoke template log prefix list aligned with the extraction helper", () => {
    const template = readDoc("docs/INSERTION_SMOKE_LOG_TEMPLATE.md");

    for (const prefix of INSERTION_SMOKE_LOG_PREFIXES) {
      expect(template).toContain(prefix);
    }
  });

  it("keeps the release checklist aligned with the extraction helper prefixes", () => {
    const checklist = readDoc("docs/RELEASE_CHECKLIST.md");

    for (const prefix of INSERTION_SMOKE_LOG_PREFIXES) {
      expect(checklist).toContain(prefix);
    }
  });

  it("documents the extraction command in both smoke docs", () => {
    const smokeDocsCommand = `${command} -- <log-file>`;

    expect(readDoc("docs/RELEASE_CHECKLIST.md")).toContain(smokeDocsCommand);
    expect(readDoc("docs/INSERTION_SMOKE_LOG_TEMPLATE.md")).toContain(smokeDocsCommand);
  });

  it("keeps the npm script and README entrypoint aligned with the extraction command", () => {
    expect(readDoc("package.json")).toContain(
      `"insertion-smoke:extract": "node scripts/extract-insertion-smoke-logs.js"`,
    );
    expect(readDoc("README.md")).toContain(`${command} -- path/to/tauri.log`);
  });

  it("documents the Windows insert verification command across release docs", () => {
    const packageJson = readDoc("package.json");
    expect(packageJson).toContain(`"test:windows-insert":`);
    expect(packageJson).toContain(`"check:windows-insert":`);
    expect(readDoc("README.md")).toContain(windowsInsertCommand);
    expect(readDoc("docs/RELEASE_CHECKLIST.md")).toContain(windowsInsertCommand);
  });
});
