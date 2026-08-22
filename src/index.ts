/******************************************************************************
 * Spine Runtimes License Agreement
 * Last updated July 28, 2023. Replaces all prior versions.
 *
 * Copyright (c) 2013-2023, Esoteric Software LLC
 *
 * Integration of the Spine Runtimes into software or otherwise creating
 * derivative works of the Spine Runtimes is permitted under the terms and
 * conditions of Section 2 of the Spine Editor License Agreement:
 * http://esotericsoftware.com/spine-editor-license
 *
 * Otherwise, it is permitted to integrate the Spine Runtimes into software or
 * otherwise create derivative works of the Spine Runtimes (collectively,
 * "Products"), provided that each user of the Products must obtain their own
 * Spine Editor license and redistribution of the Products in any form must
 * include this license and copyright notice.
 *
 * THE SPINE RUNTIMES ARE PROVIDED BY ESOTERIC SOFTWARE LLC "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL ESOTERIC SOFTWARE LLC BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES,
 * BUSINESS INTERRUPTION, OR LOSS OF USE, DATA, OR PROFITS) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THE
 * SPINE RUNTIMES, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *****************************************************************************/

export * from "@esotericsoftware/spine-core";

import {
	AnimationState,
	AnimationStateData,
	AtlasAttachmentLoader,
	BlendMode,
	Physics,
	Skeleton,
	SkeletonBinary,
	type SkeletonData,
	SkeletonJson,
	SkeletonRendererCore,
	Texture,
	TextureAtlas,
} from "@esotericsoftware/spine-core";

import {
	BlendMode as SkiaBlendMode,
	FilterMode,
	MipmapMode,
	Skia,
	TileMode,
	VertexMode,
} from "@shopify/react-native-skia";
import type {
	SkCanvas,
	SkColorFilter,
	SkImage,
	SkPaint,
	SkPoint,
	SkShader,
} from "@shopify/react-native-skia";

Skeleton.yDown = true;

type SkiaImage = {
	shaders: SkShader[];
	paintPerBlendMode: Map<BlendMode, SkPaint>;
	image: SkImage;
};

/** A {@link SkPoint} we are allowed to mutate, so the vertex pools never reallocate. */
type MutablePoint = { x: number; y: number };

// Skia blend modes for premultiplied alpha
function toSkiaBlendMode (blendMode: BlendMode) {
	switch (blendMode) {
		case BlendMode.Normal:
			return SkiaBlendMode.SrcOver;
		case BlendMode.Additive:
			return SkiaBlendMode.Plus;
		case BlendMode.Multiply:
			return SkiaBlendMode.SrcOver;
		case BlendMode.Screen:
			return SkiaBlendMode.Screen;
		default:
			return SkiaBlendMode.SrcOver;
	}
}

type NodeBufferLike = {
	readonly buffer: ArrayBufferLike;
	readonly byteOffset: number;
	readonly byteLength: number;
	toString (encoding?: "utf-8" | "utf8"): string;
};

type BinaryData = ArrayBuffer | Uint8Array | NodeBufferLike;

function binaryDataToUint8Array (buffer: BinaryData): Uint8Array {
	if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
	if (buffer instanceof Uint8Array) return buffer;
	return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function bufferToUtf8String (buffer: BinaryData) {
	const globalBuffer = (globalThis as { Buffer?: { isBuffer: (value: unknown) => boolean } }).Buffer;
	if (globalBuffer?.isBuffer(buffer)) {
		return (buffer as NodeBufferLike).toString("utf-8");
	} else if (typeof TextDecoder !== "undefined") {
		return new TextDecoder("utf-8").decode(binaryDataToUint8Array(buffer));
	} else {
		throw new Error("Unsupported environment");
	}
}

class SkiaTexture extends Texture {
	getImage (): SkiaImage {
		return this._image;
	}

	setFilters (): void { }

	setWraps (): void { }

	dispose (): void {
		const data: SkiaImage = this._image;
		for (const paint of data.paintPerBlendMode.values()) {
			paint.dispose();
		}
		for (const shader of data.shaders) {
			shader.dispose();
		}
		data.image.dispose();
		this._image = null;
	}

	static async fromFile (
		path: string,
		readFile: (path: string) => Promise<BinaryData>
	): Promise<SkiaTexture> {
		const imgData = await readFile(path);
		if (!imgData) throw new Error(`Could not load image ${path}`);
		const image = Skia.Image.MakeImageFromEncoded(
			Skia.Data.fromBytes(binaryDataToUint8Array(imgData))
		);
		if (!image) throw new Error(`Could not load image ${path}`);
		const paintPerBlendMode = new Map<BlendMode, SkPaint>();
		const shaders: SkShader[] = [];
		for (const blendMode of [
			BlendMode.Normal,
			BlendMode.Additive,
			BlendMode.Multiply,
			BlendMode.Screen,
		]) {
			const paint = Skia.Paint();
			// Skia.Paint() antialiases by default. Adjacent triangles of a mesh share
			// edges, and antialiasing each of them independently leaves translucent
			// seams along every shared edge, so it has to be turned back off.
			paint.setAntiAlias(false);
			const shader = image.makeShaderOptions(
				TileMode.Clamp,
				TileMode.Clamp,
				FilterMode.Linear,
				MipmapMode.Linear
			);
			paint.setShader(shader);
			paint.setBlendMode(toSkiaBlendMode(blendMode));
			paintPerBlendMode.set(blendMode, paint);
			shaders.push(shader);
		}
		return new SkiaTexture({ shaders, paintPerBlendMode, image });
	}
}

/**
 * Loads a {@link TextureAtlas} and its atlas page images from the given file path using the `readFile(path: string): Promise<Buffer>` function.
 * Throws an `Error` if the file or one of the atlas page images could not be loaded.
 */
export async function loadTextureAtlas (
	atlasFile: string,
	readFile: (path: string) => Promise<BinaryData>
): Promise<TextureAtlas> {
	const atlas = new TextureAtlas(bufferToUtf8String(await readFile(atlasFile)));
	const slashIndex = atlasFile.lastIndexOf("/");
	const parentDir = slashIndex >= 0 ? atlasFile.substring(0, slashIndex + 1) : "";
	for (const page of atlas.pages) {
		const texture = await SkiaTexture.fromFile(parentDir + page.name, readFile);
		page.setTexture(texture);
	}
	return atlas;
}

/**
 * Loads a {@link SkeletonData} from the given file path (`.json` or `.skel`) using the `readFile(path: string): Promise<Buffer>` function.
 * Attachments will be looked up in the provided atlas.
 */
export async function loadSkeletonData (
	skeletonFile: string,
	atlas: TextureAtlas,
	readFile: (path: string) => Promise<BinaryData>,
	scale = 1
): Promise<SkeletonData> {
	const attachmentLoader = new AtlasAttachmentLoader(atlas);
	const loader = skeletonFile.endsWith(".json")
		? new SkeletonJson(attachmentLoader)
		: new SkeletonBinary(attachmentLoader);
	loader.scale = scale;
	const data = await readFile(skeletonFile);
	if (loader instanceof SkeletonJson) {
		return loader.readSkeletonData(bufferToUtf8String(data));
	}
	return loader.readSkeletonData(binaryDataToUint8Array(data));
}

/**
 * Manages a {@link Skeleton} and its associated {@link AnimationState}. A drawable is constructed from a {@link SkeletonData}, which can
 * be shared by any number of drawables.
 */
export class SkeletonDrawable {
	public readonly skeleton: Skeleton;
	public readonly animationState: AnimationState;

	/**
	 * Constructs a new drawble from the skeleton data.
	 */
	constructor (skeletonData: SkeletonData) {
		this.skeleton = new Skeleton(skeletonData);
		this.animationState = new AnimationState(new AnimationStateData(skeletonData));
	}

	/**
	 * Updates the animation state and skeleton time by the delta time. Applies the
	 * animations to the skeleton and calculates the final pose of the skeleton.
	 *
	 * @param deltaTime the time since the last update in seconds
	 * @param physicsUpdate optional {@link Physics} update mode.
	 */
	update (deltaTime: number, physicsUpdate: Physics = Physics.update) {
		this.animationState.update(deltaTime);
		this.skeleton.update(deltaTime);
		this.animationState.apply(this.skeleton);
		this.skeleton.updateWorldTransform(physicsUpdate);
	}
}

/** Distinct tints kept alive before the color filter cache is flushed. */
const MAX_TINT_FILTERS = 64;

/** Opaque white, i.e. the skeleton, slot and attachment colors all leave the pixels untouched. */
const NO_TINT = 0xffffffff;

/**
 * Renders a {@link Skeleton} or {@link SkeletonDrawable} to a react-native-skia {@link SkCanvas}.
 */
export class SkeletonRenderer {
	private skeletonRenderer = new SkeletonRendererCore();

	// `Skia.MakeVertices` reads positions and UVs as arrays of objects rather than as
	// typed arrays, so both are pooled: the pools own the objects and only ever grow,
	// while the views are what gets handed to Skia and carry the per-command length.
	private positionPool: MutablePoint[] = [];
	private positionView: MutablePoint[] = [];
	private uvPool: MutablePoint[] = [];
	private uvView: MutablePoint[] = [];
	private indices: number[] = [];
	private tintFilters = new Map<number, SkColorFilter>();

	render (canvas: SkCanvas, skeleton: Skeleton | SkeletonDrawable) {
		if (skeleton instanceof SkeletonDrawable) skeleton = skeleton.skeleton;
		let command = this.skeletonRenderer.render(skeleton);
		while (command) {
			const { numVertices, numIndices } = command;
			if (numVertices === 0 || numIndices === 0) {
				command = command.next;
				continue;
			}
			const skiaImage: SkiaImage = command.texture.getImage();
			const paint = skiaImage.paintPerBlendMode.get(command.blendMode);
			if (paint) {
				const width = skiaImage.image.width();
				const height = skiaImage.image.height();

				const positions = this.syncView(this.positionView, this.positionPool, numVertices);
				const uvs = this.syncView(this.uvView, this.uvPool, numVertices);
				const srcPositions = command.positions;
				const srcUvs = command.uvs;
				for (let i = 0, v = 0; i < numVertices; i++, v += 2) {
					const position = positions[i];
					position.x = srcPositions[v];
					position.y = srcPositions[v + 1];
					const uv = uvs[i];
					uv.x = srcUvs[v] * width;
					uv.y = srcUvs[v + 1] * height;
				}

				const indices = this.indices;
				indices.length = numIndices;
				const srcIndices = command.indices;
				for (let i = 0; i < numIndices; i++) indices[i] = srcIndices[i];

				// Every vertex of a command carries the same color, both before and after
				// batching, so the tint rides on the paint instead of being uploaded once
				// per vertex.
				paint.setColorFilter(this.tintFilter(command.colors[0]));

				const vertices = Skia.MakeVertices(
					VertexMode.Triangles,
					positions as SkPoint[],
					uvs as SkPoint[],
					undefined,
					indices,
					false
				);
				canvas.drawVertices(vertices, SkiaBlendMode.Modulate, paint);
				vertices.dispose();
			}
			command = command.next;
		}
	}

	/** Releases the cached tint color filters. */
	dispose () {
		for (const filter of this.tintFilters.values()) filter.dispose();
		this.tintFilters.clear();
	}

	/** Points the view at the first `numVertices` pooled points, growing the pool as needed. */
	private syncView (view: MutablePoint[], pool: MutablePoint[], numVertices: number) {
		while (pool.length < numVertices) pool.push({ x: 0, y: 0 });
		if (view.length > numVertices) {
			view.length = numVertices;
		} else {
			for (let i = view.length; i < numVertices; i++) view[i] = pool[i];
		}
		return view;
	}

	/** The color filter applying an ARGB tint, or `null` if the tint is a no-op. */
	private tintFilter (color: number): SkColorFilter | null {
		if (color === NO_TINT) return null;
		let filter = this.tintFilters.get(color);
		if (!filter) {
			if (this.tintFilters.size >= MAX_TINT_FILTERS) this.dispose();
			filter = Skia.ColorFilter.MakeBlend(
				Float32Array.of(
					((color >>> 16) & 0xff) / 255,
					((color >>> 8) & 0xff) / 255,
					(color & 0xff) / 255,
					((color >>> 24) & 0xff) / 255
				),
				SkiaBlendMode.Modulate
			);
			this.tintFilters.set(color, filter);
		}
		return filter;
	}
}
