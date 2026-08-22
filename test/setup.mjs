// Fetches what test.html needs but the repository does not carry: the CanvasKit
// WASM build (copied out of node_modules) and the Spine example skeletons
// (downloaded from the spine-runtimes repository).
//
// The example assets are covered by the Spine Runtimes License and are not
// redistributed here, which is why they are fetched rather than committed.

import { mkdir, copyFile, writeFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const VENDOR = join(TEST_DIR, "vendor");
const ASSETS = join(TEST_DIR, "assets");

const BASE = "https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.3/examples";
const FILES = [
	"spineboy/export/spineboy-pro.skel",
	"spineboy/export/spineboy-pma.atlas",
	"spineboy/export/spineboy-pma.png",
	"raptor/export/raptor-pro.skel",
	"raptor/export/raptor-pma.atlas",
	"raptor/export/raptor-pma.png",
	"snowglobe/export/snowglobe-pro.skel",
	"snowglobe/export/snowglobe-pma.atlas",
	"snowglobe/export/snowglobe-pma.png",
	"snowglobe/export/snowglobe-pma_2.png",
	"snowglobe/export/snowglobe-pma_3.png",
];

await mkdir(VENDOR, { recursive: true });
await mkdir(ASSETS, { recursive: true });

for (const file of ["canvaskit.js", "canvaskit.wasm"]) {
	await copyFile(require.resolve(`canvaskit-wasm/bin/${file}`), join(VENDOR, file));
	console.log(`vendor/${file}`);
}

for (const path of FILES) {
	const name = path.split("/").pop();
	const target = join(ASSETS, name);
	const existing = await stat(target).catch(() => null);
	if (existing?.size) {
		console.log(`assets/${name} (cached)`);
		continue;
	}
	const response = await fetch(`${BASE}/${path}`);
	if (!response.ok) throw new Error(`Could not fetch ${path}: ${response.status}`);
	await writeFile(target, new Uint8Array(await response.arrayBuffer()));
	console.log(`assets/${name}`);
}

console.log("\nready — run `npm run test:pixels` or `npm run test:web`");
