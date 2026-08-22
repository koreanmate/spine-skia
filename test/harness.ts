// Renders the same skeleton twice — once with @esotericsoftware/spine-canvaskit
// (the reference) and once with this library over CanvasKit — into two raster
// surfaces of identical size, then compares the pixels.
//
// Both sides run on the same CanvasKit instance and the same spine-core, so any
// difference in the output comes from the draw step, which is the only part this
// library reimplements.

import * as ref from "@esotericsoftware/spine-canvaskit";
import * as ours from "../src/index.js";
import { JsiSkCanvas, setCanvasKit } from "./skia-web.js";

export type ReadFile = (path: string) => Promise<Uint8Array>;

export type TestCase = {
	name: string;
	atlas: string;
	skel: string;
	/** Defaults to the skeleton's first animation. */
	animation?: string;
	/** Skeleton tint, exercising the color filter path. */
	tint?: { r: number; g: number; b: number; a: number };
	scale: number;
	/** Where to place the skeleton's root, in pixels. */
	x: number;
	y: number;
};

export type DiffStats = {
	/** Largest absolute difference of any single channel, 0..255. */
	maxChannel: number;
	/** Pixels differing in any channel. */
	differing: number;
	total: number;
	/** Mean absolute channel difference across the whole image. */
	meanAbs: number;
};

export const CASES: TestCase[] = [
	{ name: "spineboy", atlas: "spineboy-pma.atlas", skel: "spineboy-pro.skel", animation: "walk", scale: 0.4, x: 256, y: 470 },
	{
		name: "spineboy tinted",
		atlas: "spineboy-pma.atlas",
		skel: "spineboy-pro.skel",
		animation: "walk",
		tint: { r: 1, g: 0.5, b: 0.25, a: 0.6 },
		scale: 0.4,
		x: 256,
		y: 470,
	},
	{ name: "raptor (meshes)", atlas: "raptor-pma.atlas", skel: "raptor-pro.skel", animation: "walk", scale: 0.28, x: 256, y: 470 },
	{ name: "snowglobe (clipping)", atlas: "snowglobe-pma.atlas", skel: "snowglobe-pro.skel", scale: 0.35, x: 256, y: 400 },
	{
		name: "snowglobe tinted (clipping)",
		atlas: "snowglobe-pma.atlas",
		skel: "snowglobe-pro.skel",
		tint: { r: 0.8, g: 0.9, b: 1, a: 0.35 },
		scale: 0.35,
		x: 256,
		y: 400,
	},
];

export const WIDTH = 512;
export const HEIGHT = 512;

/** One skeleton, rendered by both runtimes into their own raster surface. */
export class Comparison {
	private constructor (
		private readonly ck: any,
		readonly testCase: TestCase,
		private readonly refDrawable: ref.SkeletonDrawable,
		private readonly refRenderer: ref.SkeletonRenderer,
		private readonly refSurface: any,
		private readonly ourDrawable: ours.SkeletonDrawable,
		private readonly ourRenderer: ours.SkeletonRenderer,
		private readonly ourSurface: any,
		private readonly ourCanvas: any
	) { }

	static async create (ck: any, readFile: ReadFile, testCase: TestCase) {
		setCanvasKit(ck);

		const refAtlas = await ref.loadTextureAtlas(ck, testCase.atlas, readFile);
		const refData = await ref.loadSkeletonData(testCase.skel, refAtlas, readFile, testCase.scale);
		const refDrawable = new ref.SkeletonDrawable(refData);

		const ourAtlas = await ours.loadTextureAtlas(testCase.atlas, readFile);
		const ourData = await ours.loadSkeletonData(testCase.skel, ourAtlas, readFile, testCase.scale);
		const ourDrawable = new ours.SkeletonDrawable(ourData);

		const animation = testCase.animation ?? refData.animations[0].name;
		for (const drawable of [refDrawable, ourDrawable]) {
			drawable.animationState.setAnimation(0, animation, true);
			drawable.skeleton.x = testCase.x;
			drawable.skeleton.y = testCase.y;
			if (testCase.tint) {
				const { r, g, b, a } = testCase.tint;
				drawable.skeleton.color.set(r, g, b, a);
			}
		}

		const refSurface = ck.MakeSurface(WIDTH, HEIGHT);
		const ourSurface = ck.MakeSurface(WIDTH, HEIGHT);
		if (!refSurface || !ourSurface) throw new Error("Could not create a raster surface");

		return new Comparison(
			ck,
			testCase,
			refDrawable,
			new ref.SkeletonRenderer(ck),
			refSurface,
			ourDrawable,
			new ours.SkeletonRenderer(),
			ourSurface,
			new JsiSkCanvas(ck, ourSurface.getCanvas())
		);
	}

	/**
	 * Advances both skeletons by the same delta and redraws both surfaces.
	 * Returns how long each renderer took, in milliseconds. Those timings say
	 * something about CanvasKit, not about a phone.
	 */
	draw (deltaTime: number) {
		this.refDrawable.update(deltaTime);
		this.ourDrawable.update(deltaTime);

		const refCanvas = this.refSurface.getCanvas();
		refCanvas.clear(this.ck.TRANSPARENT);
		const refStart = performance.now();
		this.refRenderer.render(refCanvas, this.refDrawable);
		const refMs = performance.now() - refStart;
		this.refSurface.flush();

		this.ourCanvas.clear(this.ck.TRANSPARENT);
		const ourStart = performance.now();
		this.ourRenderer.render(this.ourCanvas, this.ourDrawable);
		const ourMs = performance.now() - ourStart;
		this.ourSurface.flush();

		return { ours: ourMs, reference: refMs };
	}

	/** Unpremultiplied RGBA of both surfaces, as drawn. */
	pixels (): { ours: Uint8Array; reference: Uint8Array } {
		return { ours: this.read(this.ourSurface), reference: this.read(this.refSurface) };
	}

	/** PNG bytes of both surfaces, for saving. */
	pngs (): { ours: Uint8Array; reference: Uint8Array } {
		const encode = (surface: any) => {
			const image = surface.makeImageSnapshot();
			const bytes = image.encodeToBytes();
			image.delete();
			if (!bytes) throw new Error("Could not encode the surface as PNG");
			return bytes as Uint8Array;
		};
		return { ours: encode(this.ourSurface), reference: encode(this.refSurface) };
	}

	private read (surface: any): Uint8Array {
		const image = surface.makeImageSnapshot();
		const pixels = image.readPixels(0, 0, {
			width: WIDTH,
			height: HEIGHT,
			colorType: this.ck.ColorType.RGBA_8888,
			alphaType: this.ck.AlphaType.Unpremul,
			colorSpace: this.ck.ColorSpace.SRGB,
		});
		image.delete();
		return new Uint8Array(pixels);
	}
}

/** Per-channel comparison, plus an amplified difference image for display. */
export function diff (ours: Uint8Array, reference: Uint8Array) {
	let maxChannel = 0;
	let differing = 0;
	let sum = 0;
	const image = new Uint8Array(ours.length);
	for (let i = 0; i < ours.length; i += 4) {
		let worst = 0;
		for (let c = 0; c < 4; c++) {
			const delta = Math.abs(ours[i + c] - reference[i + c]);
			sum += delta;
			if (delta > worst) worst = delta;
		}
		if (worst > 0) differing++;
		if (worst > maxChannel) maxChannel = worst;
		// Amplify so a difference of 1 is still visible.
		const shown = Math.min(255, worst * 32);
		image[i] = shown;
		image[i + 1] = shown > 0 ? 0 : 0;
		image[i + 2] = shown > 0 ? 0 : 0;
		image[i + 3] = 255;
	}
	const stats: DiffStats = {
		maxChannel,
		differing,
		total: ours.length / 4,
		meanAbs: sum / ours.length,
	};
	return { stats, image };
}

/** True if the surfaces are blank, which would make a passing diff meaningless. */
export function isBlank (pixels: Uint8Array) {
	for (let i = 3; i < pixels.length; i += 4) {
		if (pixels[i] !== 0) return false;
	}
	return true;
}
