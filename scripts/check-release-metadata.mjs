import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const packages = [
  "package.json",
  "cli/package.json",
  "sdk/js/package.json",
  "sdk/react/package.json",
  "sdk/angular/package.json",
  "sdk/vue/package.json",
  "sdk/php/composer.json",
];
const clientLicenses = [
  "cli",
  "sdk",
  ..."angular dotnet go java js kotlin php python react ruby swift vue"
    .split(" ")
    .map((name) => "sdk/" + name),
].map((dir) => dir + "/LICENSE");
const native = {
  "sdk/kotlin/build.gradle.kts": /name\.set\("([^"]+)"\)/,
  "sdk/python/pyproject.toml": /^license\s*=\s*"([^"]+)"\s*$/m,
  "sdk/ruby/bablefy.gemspec": /^\s*s\.license\s*=\s*"([^"]+)"\s*$/m,
  "sdk/java/pom.xml": /<licenses>\s*<license>\s*<name>([^<]+)<\/name>/,
  "sdk/dotnet/src/Bablefy.csproj": /<PackageLicenseExpression>([^<]+)<\/PackageLicenseExpression>/,
};
export function inspect(files, approval, commit) {
  const errors = [];
  const { license } = approval;
  if (
    license !== "Apache-2.0" ||
    approval.clientLicense !== "MIT" ||
    approval.commit !== commit ||
    approval.rightsReviewed !== true
  )
    errors.push("Missing license and rights approval for this revision");
  if (approval.privateReporting !== true) errors.push("Confirm private reporting is enabled");
  for (const [path, key] of [
    ["LICENSE", "licenseHash"],
    ["NOTICE", "noticeHash"],
    ["THIRD_PARTY_NOTICES.txt", "thirdPartyNoticesHash"],
    ...clientLicenses.map((path) => [path, "clientLicenseHash"]),
  ]) {
    if (!files[path]?.trim() || hash(files[path]) !== approval[key])
      errors.push(path + " missing or differs from reviewed text");
  }
  for (const path of [...packages, ...Object.keys(native)]) {
    let actual;
    try {
      actual = native[path]
        ? files[path].match(native[path])?.[1]
        : JSON.parse(files[path]).license;
    } catch {
      actual = null;
    }
    if (!actual || actual !== (path === "package.json" ? "Apache-2.0" : "MIT"))
      errors.push(path + " missing or inconsistent license");
  }
  if (!files["SECURITY.md"]?.includes("security/advisories/new"))
    errors.push("SECURITY.md private reporting missing");
  if (!files["CONTRIBUTING.md"]?.includes("bun run test"))
    errors.push("CONTRIBUTING.md verification missing");
  return errors;
}
function main() {
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = git("rev-parse", "HEAD");
  const tag = process.env.GITHUB_REF_NAME || git("tag", "--points-at", commit).split("\n")[0];
  const files = {};
  for (const path of [
    ...packages,
    ...clientLicenses,
    ...Object.keys(native),
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.txt",
    "CONTRIBUTING.md",
    "SECURITY.md",
  ]) {
    try {
      files[path] = readFileSync(path, "utf8");
    } catch {
      files[path] = "";
    }
  }
  const errors = inspect(files, JSON.parse(process.env.RELEASE_APPROVAL || "{}"), commit);
  if (
    !/^v\d+\.\d+\.\d+$/.test(tag) ||
    git("rev-parse", "refs/tags/" + tag + "^{commit}") !== commit ||
    (process.env.GITHUB_REF && process.env.GITHUB_REF !== "refs/tags/" + tag)
  )
    errors.push("Check out the exact release tag vX.Y.Z");
  if (git("status", "--porcelain")) errors.push("Release requires a clean checkout");
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  const dir = "release-candidate";
  mkdirSync(dir);
  const archive = dir + "/source.tar";
  git("archive", "--format=tar", "--prefix=bablefy-" + tag + "/", "--output=" + archive, commit);
  const clients = Object.fromEntries(
    packages.slice(1).map((path) => [path, JSON.parse(files[path]).version || tag]),
  );
  const metadata = {
    commit,
    tag,
    license: JSON.parse(files["package.json"]).license,
    clientLicense: JSON.parse(files["cli/package.json"]).license,
    clients,
    server: tag,
    compatibility:
      "Bundled clients at this revision target REST v1 or the bundled OTA distribution format. See sdk/README.md.",
    sourceSha256: hash(readFileSync(archive)),
  };
  writeFileSync(dir + "/manifest.json", JSON.stringify(metadata, null, 2) + "\n");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main();
  } catch {
    console.error(
      "Release check failed. Verify approval JSON, checkout, tag and output directory.",
    );
    process.exitCode = 1;
  }
}
