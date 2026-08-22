// Headless version of test.html: renders every case with both runtimes on
// CanvasKit, diffs the pixels, writes the images to test/out/ and fails if the
// two runtimes disagree.

import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import CanvasKitInit from "canvaskit-wasm";
import { CASES, Comparison, HEIGHT, WIDTH, diff, isBlank } from "./harness.js";

const require = createRequire(import.meta.url);
const TEST_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const ASSETS = join(TEST_DIR, "assets");
const OUT = join(TEST_DIR, "out");

// Frames to compare, so the comparison covers more than the setup pose.
const CHECKPOINTS = [1, 10, 30, 60];
const DT = 1 / 60;

// Both runtimes multiply the same 8-bit tint, one per vertex and one through a
// color filter, so rounding may differ by a hair but not more.
const MAX_CHANNEL = 2;

const ck = await CanvasKitInit({
	locateFile: (file: string) => require.resolve(`canvaskit-wasm/bin/${file}`),
});

await mkdir(OUT, { recursive: true });

const read = (path: string) => readFile(join(ASSETS, path)).then((b) => new Uint8Array(b));

function encodePng (bytes: Uint8Array) {
	const image = ck.MakeImage(
		{
			width: WIDTH,
			height: HEIGHT,
			colorType: ck.ColorType.RGBA_8888,
			alphaType: ck.AlphaType.Unpremul,
			colorSpace: ck.ColorSpace.SRGB,
		},
		bytes,
		WIDTH * 4
	);
	if (!image) throw new Error("Could not build the diff image");
	const png = image.encodeToBytes();
	image.delete();
	if (!png) throw new Error("Could not encode the diff image");
	return png;
}

const rows = [];
let failures = 0;

for (const testCase of CASES) {
	const comparison = await Comparison.create(ck, read, testCase);
	const slug = testCase.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();

	let worst = { stats: { maxChannel: -1, differing: 0, total: 0, meanAbs: 0 }, frame: 0 };
	let worstImage: Uint8Array | null = null;
	let blankFrames = 0;
	let coverage = 0;

	let frame = 0;
	for (const checkpoint of CHECKPOINTS) {
		while (frame < checkpoint) {
			comparison.draw(DT);
			frame++;
		}
		const { ours, reference } = comparison.pixels();
		if (isBlank(ours) || isBlank(reference)) blankFrames++;
		let opaque = 0;
		for (let i = 3; i < ours.length; i += 4) if (ours[i] !== 0) opaque++;
		coverage = Math.max(coverage, opaque / (ours.length / 4));

		const result = diff(ours, reference);
		if (result.stats.maxChannel > worst.stats.maxChannel) {
			worst = { stats: result.stats, frame };
			worstImage = result.image;
		}
	}

	const pngs = comparison.pngs();
	await writeFile(join(OUT, `${slug}-ours.png`), pngs.ours);
	await writeFile(join(OUT, `${slug}-reference.png`), pngs.reference);
	if (worstImage) await writeFile(join(OUT, `${slug}-diff.png`), encodePng(worstImage));

	const failed = blankFrames > 0 || worst.stats.maxChannel > MAX_CHANNEL;
	if (failed) failures++;

	rows.push({
		case: testCase.name,
		"worst frame": worst.frame,
		"max channel": worst.stats.maxChannel,
		"differing px": `${worst.stats.differing}/${worst.stats.total}`,
		"mean abs": worst.stats.meanAbs.toFixed(4),
		"skeleton covers": `${(coverage * 100).toFixed(1)}%`,
		blank: blankFrames > 0 ? `YES (${blankFrames})` : "no",
		result: failed ? "FAIL" : "pass",
	});
}

console.log(`${WIDTH}x${HEIGHT} raster surfaces, frames compared: ${CHECKPOINTS.join(", ")}\n`);
console.table(rows);
console.log(`\nimages written to ${OUT}`);

if (failures) {
	console.log(`\nFAIL — ${failures} case(s) differ from the reference by more than ${MAX_CHANNEL}/255.`);
	process.exit(1);
}
console.log(`\nPASS — every case matches the reference within ${MAX_CHANNEL}/255.`);
