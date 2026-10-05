import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const digest = (value) => createHash("sha256").update(value).digest("hex");

export function sourceIdentity(root) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .split("\0")
    .filter((file) =>
      /^(src\/|src-tauri\/(src\/|capabilities\/)|scripts\/|package(-lock)?\.json$|src-tauri\/(Cargo\.(toml|lock)|.*\.json)$)/.test(
        file,
      ),
    )
    .sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file}\0`);
    try {
      hash.update(readFileSync(join(root, file)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      hash.update("<deleted>");
    }
  }
  return {
    sha: git("rev-parse", "HEAD"),
    sourceDigest: hash.digest("hex"),
    dirty: Boolean(git("status", "--porcelain")),
  };
}

export function attestBuild(root, artifact, identity) {
  const after = sourceIdentity(root);
  if (after.sha !== identity.sha || after.sourceDigest !== identity.sourceDigest) {
    throw new Error("Source changed during the desktop build; rebuild before acceptance");
  }
  const attestation = { ...identity, artifact, artifactDigest: digest(readFileSync(artifact)) };
  writeFileSync(`${artifact}.e2e-build.json`, `${JSON.stringify(attestation, null, 2)}\n`);
  return attestation;
}

export function verifyBuild(artifact, identity) {
  const record = JSON.parse(readFileSync(`${artifact}.e2e-build.json`, "utf8"));
  if (
    record.sha !== identity.sha ||
    record.sourceDigest !== identity.sourceDigest ||
    record.artifactDigest !== digest(readFileSync(artifact))
  ) {
    throw new Error("Desktop artifact does not match current source; run without --skip-build");
  }
  return record;
}

export const manualScenarios = [
  "rapid-voice-concurrency",
  "streaming-cancel",
  "qa-cancel-late-result",
  "clipboard-multiple-formats",
  "ime-restoration",
  "large-video-preview-seek",
  "real-asr-providers",
  "native-credentials-cross-process",
  "signed-release",
];

export function writeEvidence(root, build, platform, status, { skipDirectInsert = false } = {}) {
  const scenarios = [
    ...[
      "ordered-insertion",
      "rapid-id-alias",
      "file-list-and-partial-output",
      "two-target-window-routing",
      "text-clipboard-restoration",
    ].map((scenario) => ({ scenario, result: status })),
    {
      scenario: "direct-insertion",
      result: skipDirectInsert ? "not-run" : status,
      limitation: skipDirectInsert ? "--skip-direct-insert" : undefined,
    },
    ...manualScenarios.map((scenario) => ({
      scenario,
      result: "pending",
      limitation: "Separate exclusive native acceptance required",
    })),
    ...(platform === "win32" ?
      [
        {
          scenario: "windows-tsf-install-register",
          result: "pending",
          limitation: "Installed Windows release required",
        },
      ]
    : []),
  ];
  const path = join(root, "test-results", "desktop-e2e", `${platform}-${Date.now()}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ ...build, platform, timestamp: new Date().toISOString(), scenarios, limitation: "On suite failure, scenarios are conservatively unverified; debug runner does not establish signed-release acceptance" }, null, 2)}\n`,
  );
  return path;
}
