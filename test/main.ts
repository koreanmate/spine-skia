// Browser entry point for test.html. Animates one case at a time, blitting both
// runtimes' output plus the difference, and reports the pixel comparison live.

import type { CanvasKit } from "canvaskit-wasm";
import { CASES, Comparison, HEIGHT, WIDTH, diff, isBlank } from "./harness.js";

declare global {
	interface Window {
		CanvasKitInit: (options: { locateFile: (file: string) => string }) => Promise<CanvasKit>;
	}
}

const DT = 1 / 60;

const element = <T extends HTMLElement>(id: string) => {
	const found = document.getElementById(id);
	if (!found) throw new Error(`Missing #${id}`);
	return found as T;
};

const picker = element<HTMLSelectElement>("case");
const playButton = element<HTMLButtonElement>("play");
const verdict = element("verdict");
const readout = element("readout");
const canvases = {
	ours: element<HTMLCanvasElement>("ours"),
	reference: element<HTMLCanvasElement>("reference"),
	difference: element<HTMLCanvasElement>("difference"),
};

const contexts = Object.fromEntries(
	Object.entries(canvases).map(([name, canvas]) => {
		canvas.width = WIDTH;
		canvas.height = HEIGHT;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("No 2d context");
		return [name, context];
	})
) as Record<keyof typeof canvases, CanvasRenderingContext2D>;

function blit (context: CanvasRenderingContext2D, pixels: Uint8Array) {
	context.putImageData(new ImageData(new Uint8ClampedArray(pixels), WIDTH, HEIGHT), 0, 0);
}

for (const [index, testCase] of CASES.entries()) {
	const option = document.createElement("option");
	option.value = String(index);
	option.textContent = testCase.name;
	picker.append(option);
}

const ck = await window.CanvasKitInit({ locateFile: (file) => `./vendor/${file}` });

const read = async (path: string) => {
	const response = await fetch(`./assets/${path}`);
	if (!response.ok) throw new Error(`Could not fetch ${path}: ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
};

let comparison: Comparison | null = null;
let playing = true;
let frame = 0;
let worstChannel = 0;
let smoothedOurs = 0;
let smoothedReference = 0;
let lastTimestamp = 0;
let smoothedFps = 0;

async function select (index: number) {
	comparison = null;
	verdict.textContent = "loading…";
	verdict.className = "badge loading";
	comparison = await Comparison.create(ck, read, CASES[index]);
	frame = 0;
	worstChannel = 0;
	smoothedOurs = 0;
	smoothedReference = 0;
}

picker.addEventListener("change", () => void select(Number(picker.value)));
playButton.addEventListener("click", () => {
	playing = !playing;
	playButton.textContent = playing ? "Pause" : "Play";
});

function tick (timestamp: number) {
	requestAnimationFrame(tick);
	if (!comparison) return;

	if (lastTimestamp) {
		const fps = 1000 / Math.max(1, timestamp - lastTimestamp);
		smoothedFps = smoothedFps ? smoothedFps * 0.9 + fps * 0.1 : fps;
	}
	lastTimestamp = timestamp;

	const timings = comparison.draw(playing ? DT : 0);
	frame++;
	smoothedOurs = smoothedOurs ? smoothedOurs * 0.9 + timings.ours * 0.1 : timings.ours;
	smoothedReference = smoothedReference
		? smoothedReference * 0.9 + timings.reference * 0.1
		: timings.reference;

	const { ours, reference } = comparison.pixels();
	const result = diff(ours, reference);
	worstChannel = Math.max(worstChannel, result.stats.maxChannel);

	blit(contexts.ours, ours);
	blit(contexts.reference, reference);
	blit(contexts.difference, result.image);

	const blank = isBlank(ours);
	const failing = blank || worstChannel > 2;
	verdict.textContent = blank
		? "nothing drawn"
		: failing
			? `differs by ${worstChannel}/255`
			: worstChannel === 0
				? "pixel identical"
				: `within ${worstChannel}/255`;
	verdict.className = `badge ${failing ? "fail" : "pass"}`;

	readout.textContent = [
		`frame ${frame}`,
		`worst channel ${worstChannel}/255`,
		`differing ${result.stats.differing}/${result.stats.total}`,
		`mean abs ${result.stats.meanAbs.toFixed(4)}`,
		`render: ours ${smoothedOurs.toFixed(2)}ms / reference ${smoothedReference.toFixed(2)}ms`,
		`${smoothedFps.toFixed(0)} fps (includes two pixel readbacks)`,
	].join("  ·  ");
}

await select(0);
requestAnimationFrame(tick);
