// Stands in for "@shopify/react-native-skia" when the library is bundled for a
// browser or for Node. The real package entry point pulls in React Native
// internals, but its web backend under lib/module/skia/web is plain JavaScript
// over CanvasKit, so we assemble the same `Skia` object from it directly.
//
// Imports below are relative on purpose: esbuild rewrites the bare package
// specifier to this file, and a relative path is not subject to that rewrite.

import type { CanvasKit } from "canvaskit-wasm";

import { JsiSkApi } from "../node_modules/@shopify/react-native-skia/lib/module/skia/web/JsiSkia.js";
import type { Skia as SkiaApi } from "../node_modules/@shopify/react-native-skia/lib/module/skia/types/Skia.js";

export { BlendMode } from "../node_modules/@shopify/react-native-skia/lib/module/skia/types/Paint/BlendMode.js";
export {
	FilterMode,
	MipmapMode,
} from "../node_modules/@shopify/react-native-skia/lib/module/skia/types/Image/Image.js";
export { TileMode } from "../node_modules/@shopify/react-native-skia/lib/module/skia/types/ImageFilter/ImageFilter.js";
export { VertexMode } from "../node_modules/@shopify/react-native-skia/lib/module/skia/types/Vertices/Vertices.js";
export { JsiSkCanvas } from "../node_modules/@shopify/react-native-skia/lib/module/skia/web/JsiSkCanvas.js";

let api: SkiaApi | null = null;

/** Builds the `Skia` object once CanvasKit has finished loading. */
export function setCanvasKit (canvasKit: CanvasKit) {
	api = JsiSkApi(canvasKit);
}

// The library captures `Skia` at import time but only reads from it while
// rendering, so a proxy is enough to defer to the CanvasKit-backed object.
export const Skia: SkiaApi = new Proxy({} as SkiaApi, {
	get (_target, property) {
		if (!api) throw new Error("setCanvasKit() must be called before using Skia");
		return api[property as keyof SkiaApi];
	},
});
