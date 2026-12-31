import test from "node:test";
import assert from "node:assert/strict";
import { inspect } from "./check-release-metadata.mjs";
import { createHash } from "node:crypto";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const commit = "a".repeat(40);
const approval = {
  commit,
  license: "Apache-2.0",
  clientLicense: "MIT",
  clientLicenseHash: hash("client license"),
  rightsReviewed: true,
  licenseHash: hash("fixture license"),
  noticeHash: hash("fixture notice"),
  thirdPartyNoticesHash: hash("third-party terms"),
  privateReporting: true,
};
const files = {
  LICENSE: "fixture license",
  NOTICE: "fixture notice",
  "THIRD_PARTY_NOTICES.txt": "third-party terms",
  "SECURITY.md": "security/advisories/new",
  "CONTRIBUTING.md": "bun run test",
  "sdk/ruby/bablefy.gemspec": 's.license = "MIT"',
  "sdk/python/pyproject.toml": 'license = "MIT"',
  "sdk/java/pom.xml": "<licenses><license><name>MIT</name></license></licenses>",
  "sdk/dotnet/src/Bablefy.csproj": "<PackageLicenseExpression>MIT</PackageLicenseExpression>",
};
for (const name of [
  "package.json",
  "cli/package.json",
  "sdk/js/package.json",
  "sdk/react/package.json",
  "sdk/angular/package.json",
  "sdk/vue/package.json",
  "sdk/php/composer.json",
])
  files[name] = '{"license":"MIT"}';
files["package.json"] = '{"license":"Apache-2.0"}';
for (const dir of [
  "cli",
  "sdk",
  ..."angular dotnet go java js kotlin php python react ruby swift vue"
    .split(" ")
    .map((name) => "sdk/" + name),
])
  files[dir + "/LICENSE"] = "client license";
files["sdk/kotlin/build.gradle.kts"] = 'name.set("MIT")';
test("rejects missing review, modified notices and inconsistent metadata", () => {
  assert.deepEqual(inspect(files, approval, commit), []);
  for (const path of Object.keys(files))
    assert.ok(
      inspect({ ...files, [path]: "" }, approval, commit).some((error) => error.includes(path)),
      path,
    );
  for (const patch of [
    { rightsReviewed: false },
    { commit: "bad" },
    { license: "MIT" },
    { clientLicense: "Apache-2.0" },
    { clientLicenseHash: "wrong" },
    { thirdPartyNoticesHash: "wrong" },
    { privateReporting: false },
  ])
    assert.ok(inspect(files, { ...approval, ...patch }, commit).length);
  assert.ok(inspect({ ...files, NOTICE: "different" }, approval, commit).length);
  assert.ok(
    inspect({ ...files, "cli/package.json": '{"license":"Apache-2.0"}' }, approval, commit).length,
  );
});
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
test("tagged source and provenance reproduce in a disposable repository", () => {
  const cwd = mkdtempSync(join(tmpdir(), "release-fixture-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git("init", "-q");
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "fixture");
    git("tag", "v1.0.0");
    const revision = git("rev-parse", "HEAD");
    function build() {
      execFileSync(process.execPath, [resolve("scripts/check-release-metadata.mjs")], {
        cwd,
        env: {
          ...process.env,
          GITHUB_REF: "refs/tags/v1.0.0",
          GITHUB_REF_NAME: "v1.0.0",
          RELEASE_APPROVAL: JSON.stringify({ ...approval, commit: revision }),
        },
      });
      const dir = join(cwd, "release-candidate");
      const result = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      assert.equal(result.commit, revision);
      assert.equal(result.license, "Apache-2.0");
      assert.equal(result.clientLicense, "MIT");
      assert.equal(result.sourceSha256, hash(readFileSync(join(dir, "source.tar"))));
      rmSync(dir, { recursive: true });
      return result;
    }
    assert.deepEqual(build(), build());
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
