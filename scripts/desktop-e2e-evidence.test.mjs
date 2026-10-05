import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sourceIdentity, attestBuild, verifyBuild, writeEvidence } from "./desktop-e2e-evidence.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "desktop-evidence-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "entry.ts"), "initial source");
  git("add", ".");
  git("commit", "-m", "fixture");
  const artifact = join(root, "fixture.exe");
  writeFileSync(artifact, "binary");
  return { root, artifact, git };
}

test("skip-build rejects changed source, SHA, or artifact bytes", () => {
  const { root, artifact, git } = fixture();
  try {
    const identity = sourceIdentity(root);
    attestBuild(root, artifact, identity);
    assert.equal(verifyBuild(artifact, identity).sha, identity.sha);
    writeFileSync(join(root, "src", "entry.ts"), "changed");
    assert.throws(() => verifyBuild(artifact, sourceIdentity(root)), /does not match/);
    writeFileSync(join(root, "src", "entry.ts"), "initial source");
    git("commit", "--allow-empty", "-m", "new SHA");
    assert.throws(() => verifyBuild(artifact, sourceIdentity(root)), /does not match/);
    writeFileSync(artifact, "another binary");
    assert.throws(() => verifyBuild(artifact, identity), /does not match/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("source changed while building cannot acquire an attestation", () => {
  const { root, artifact } = fixture();
  try {
    const identity = sourceIdentity(root);
    writeFileSync(join(root, "src", "late.ts"), "late untracked source");
    assert.throws(() => attestBuild(root, artifact, identity), /Source changed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("native evidence lists unexecuted acceptance independently of suite success", () => {
  const { root, artifact } = fixture();
  try {
    const build = attestBuild(root, artifact, sourceIdentity(root));
    const path = writeEvidence(root, build, "win32", "passed", { skipDirectInsert: true });
    const report = JSON.parse(readFileSync(path));
    assert.equal(report.sha, build.sha);
    assert.equal(report.platform, "win32");
    assert.equal(report.artifactDigest, build.artifactDigest);
    assert.equal(report.scenarios.find((row) => row.scenario === "two-target-window-routing").result, "passed");
    assert.equal(report.scenarios.find((row) => row.scenario === "direct-insertion").result, "not-run");
    for (const scenario of ["signed-release", "qa-cancel-late-result", "windows-tsf-install-register"]) {
      assert.equal(report.scenarios.find((row) => row.scenario === scenario).result, "pending");
    }
    const failed = JSON.parse(readFileSync(writeEvidence(root, build, "darwin", "not-run")));
    assert.ok(!failed.scenarios.some((row) => row.result === "passed"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
