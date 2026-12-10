import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, utimes, writeFile } from "node:fs/promises";
import { constants } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
let child;
let stopSignal;

function stop(signal) {
  stopSignal = signal;
  child?.kill(signal);
}

process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

async function applyDevIcon() {
  if (process.platform !== "darwin" || process.env.ELECTRON_OVERRIDE_DIST_PATH) return;

  // Importing Electron resolves its executable and downloads the bundle if needed.
  const bundle = resolve(dirname(electron), "../..");
  const target = resolve(bundle, "Contents/Resources/electron.icns");
  const icon = await readFile(new URL("../assets/pagedock-app-icon.icns", import.meta.url));
  if ((await readFile(target)).equals(icon)) return;

  await writeFile(target, icon);
  const now = new Date();
  await utimes(bundle, now, now);
}

async function run() {
  await applyDevIcon().catch((error) => console.warn("Could not apply the PageDock development icon:", error.message));
  if (stopSignal) return 128 + constants.signals[stopSignal];
  const server = await createServer({ root });
  try {
    if (!stopSignal) await server.listen();
    if (stopSignal) return 128 + constants.signals[stopSignal];

    const url = server.resolvedUrls?.local[0];
    if (!url) throw new Error("Vite did not provide a local address.");
    console.log(`PageDock development server: ${url}`);

    child = spawn(electron, ["."], {
      cwd: root,
      env: { ...process.env, VITE_DEV_SERVER_URL: url },
      stdio: "inherit",
    });
    const [code, signal] = await once(child, "exit");
    if (stopSignal) return 128 + constants.signals[stopSignal];
    return code ?? (signal ? 128 + constants.signals[signal] : 1);
  } finally {
    await server.close();
  }
}

try {
  process.exitCode = await run();
} catch (error) {
  console.error("Could not start PageDock development:", error);
  process.exitCode = 1;
}
