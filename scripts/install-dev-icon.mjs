#!/usr/bin/env node
// Puts the PageDock icon into the Electron shell that `npm run dev` runs.
//
// macOS only lights up an icon that comes from an app bundle, and
// `npm run dev` starts the Electron.app shell that lives in node_modules.
// That shell is replaced whenever Electron is installed, so this runs from
// postinstall, and from build:icon when the icon itself changes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("install:dev-icon: not macOS, skipping");
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "assets/pagedock-app-icon.icns");
const bundle = path.join(root, "node_modules/electron/dist/Electron.app");
const resources = path.join(bundle, "Contents/Resources");
const target = path.join(resources, "electron.icns");

if (!fs.existsSync(source)) {
  console.error(`install:dev-icon: ${source} is missing. Run "npm run build:icon" first.`);
  process.exit(1);
}
if (!fs.existsSync(target)) {
  console.error(`install:dev-icon: ${target} is missing. Run "npm install" first.`);
  process.exit(1);
}

const icon = fs.readFileSync(source);
if (!fs.readFileSync(target).equals(icon)) {
  fs.writeFileSync(target, icon);
  // macOS keeps serving the icon it cached until the bundle's date changes.
  const now = new Date();
  fs.utimesSync(bundle, now, now);
  console.log("install:dev-icon: PageDock icon installed in the Electron dev shell");
} else {
  console.log("install:dev-icon: PageDock icon already installed");
}
