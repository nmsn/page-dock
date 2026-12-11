#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const tag = `v${pkg.version}`;

const assets = [
  "latest-mac.yml",
  `PageDock-${pkg.version}-arm64-mac.zip`,
  `PageDock-${pkg.version}-arm64-mac.zip.blockmap`,
].map((name) => path.join(ROOT, "release", name));

const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

const branch = git(["branch", "--show-current"]);
if (branch !== "main") {
  console.error(`Releases must be published from main; current branch is ${branch || "detached HEAD"}.`);
  process.exit(1);
}

if (git(["status", "--porcelain"])) {
  console.error("Release from a clean working tree. Commit and push all changes first.");
  process.exit(1);
}

execFileSync("git", ["fetch", "origin", "main", "--tags"], { cwd: ROOT, stdio: "inherit" });
const commit = git(["rev-parse", "HEAD"]);
const remoteMain = git(["rev-parse", "origin/main"]);
if (commit !== remoteMain) {
  console.error("Local main must match origin/main before publishing. Push or update main, then retry.");
  process.exit(1);
}

let existingTagCommit = null;
try {
  existingTagCommit = git(["rev-parse", `refs/tags/${tag}^{commit}`]);
} catch {
  existingTagCommit = null;
}

if (existingTagCommit && existingTagCommit !== commit) {
  console.error(`Tag ${tag} already points to another commit. Increase package.json version instead of moving a published tag.`);
  process.exit(1);
}

const missingFiles = assets.filter((file) => !fs.existsSync(file));
if (missingFiles.length > 0) {
  console.error(`Missing release artifacts for ${tag}: ${missingFiles.map((file) => path.basename(file)).join(", ")}`);
  process.exit(1);
}

const updateInfo = fs.readFileSync(assets[0], "utf8");
if (!new RegExp(`^version: ${pkg.version.replaceAll(".", "\\.")}$`, "m").test(updateInfo)) {
  console.error(`release/latest-mac.yml does not match ${tag}. Rebuild before publishing.`);
  process.exit(1);
}

const run = (args, { retry = true } = {}) => {
  const attempts = retry ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return execFileSync("gh", args, { cwd: ROOT, stdio: "inherit" });
    } catch (error) {
      if (attempt === attempts) throw error;
      console.error(`gh ${args.slice(0, 2).join(" ")} failed (attempt ${attempt}/${attempts}), retrying...`);
    }
  }
  return undefined;
};

let releaseExists = true;
try {
  execFileSync("gh", ["release", "view", tag, "--json", "tagName"], { cwd: ROOT, stdio: "pipe" });
} catch {
  releaseExists = false;
}

if (releaseExists) {
  run(["release", "upload", tag, ...assets, "--clobber"]);
  run(["release", "edit", tag, "--draft=false"]);
} else {
  run(["release", "create", tag, ...assets, "--title", tag, "--generate-notes", "--target", commit], { retry: false });
}

const release = JSON.parse(execFileSync("gh", ["release", "view", tag, "--json", "isDraft,assets"], { cwd: ROOT, encoding: "utf8" }));
const uploaded = new Set(release.assets.map((asset) => asset.name));
const missing = assets.map((file) => path.basename(file)).filter((name) => !uploaded.has(name));

if (release.isDraft || missing.length > 0) {
  console.error(`Release ${tag} is incomplete: draft=${release.isDraft}, missing=${missing.join(", ")}`);
  process.exit(1);
}

console.log(`Published ${tag} with ${uploaded.size} assets.`);
