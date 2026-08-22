# spine-skia

Spine skeletal animation for React Native, drawn with [Skia](https://shopify.github.io/react-native-skia/).

Spine ships official runtimes for WebGL, Canvas, Unity, Godot and others, but none for
React Native. This library fills that gap: the animation core is the unmodified official
`@esotericsoftware/spine-core`, and only the drawing step is reimplemented on top of
`@shopify/react-native-skia`.

It mirrors the API of the official
[`@esotericsoftware/spine-canvaskit`](https://www.npmjs.com/package/@esotericsoftware/spine-canvaskit)
runtime, so code written against that runtime ports over with essentially no changes.

## Status

The renderer is verified **pixel-identical** to the official CanvasKit runtime across
regions, meshes, clipping, multi-page atlases, every blend mode and tinting — see
[Testing](#testing). What has **not** been measured yet is per-frame cost on a real
device, which is the open question for this approach; see
[Performance](#performance-the-open-question).

## Install

Not published to npm — the Spine Runtimes License requires every user of a product
including this code to hold their own Spine Editor license, so publishing publicly needs a
deliberate decision first (see [License and attribution](#license-and-attribution)).
Until then, consume it from a checkout:

```sh
git clone <this repo> && cd spine-skia && npm install && npm run build
# then, from your app:
npm install file:../spine-skia
```

`@shopify/react-native-skia` (>= 2.2.12, < 2.10) is a peer dependency and is expected to be
installed and working in your app already. `@esotericsoftware/spine-core` comes along as a
direct dependency, and this package re-exports all of it, so `AnimationState`,
`Skeleton`, `TrackEntry`, `Physics` and friends are importable from here.

The upper bound is a packaging decision, not a technical limit: this code is verified
working on 2.11.0 too. react-native-skia 2.10.0 introduced a peer requirement on
`react-native-worklets >= 0.7.0`, and consuming apps pinned to an earlier worklets release
cannot resolve it. Because npm does not backtrack version selection on an optional peer
conflict, a range that merely *permits* 2.10+ is enough for npm to choose it and fail. The
cap keeps resolution deterministic for those apps; raise it once your app is on worklets
0.7 or later.

## Usage

Loading is deliberately I/O agnostic: you pass in a `readFile` function returning bytes,
because React Native has no filesystem of its own. Anything that resolves to a
`Uint8Array` works — `fetch`, `expo-asset`, `react-native-fs`, a bundled asset resolver.

```ts
import {
	loadTextureAtlas,
	loadSkeletonData,
	SkeletonDrawable,
	SkeletonRenderer,
} from "@webtoontoday/spine-skia";

const readFile = async (path: string) => {
	const response = await fetch(`${BASE_URL}/${path}`);
	if (!response.ok) throw new Error(`Could not load ${path}`);
	return new Uint8Array(await response.arrayBuffer());
};

// The atlas resolves its page images relative to the atlas file's own directory.
const atlas = await loadTextureAtlas("spineboy.atlas", readFile);
const skeletonData = await loadSkeletonData("spineboy.skel", atlas, readFile, 0.5);

// One SkeletonData can back any number of drawables.
const drawable = new SkeletonDrawable(skeletonData);
drawable.animationState.setAnimation(0, "walk", true);
drawable.skeleton.x = 200;
drawable.skeleton.y = 400;

const renderer = new SkeletonRenderer();

// Per frame: advance, then draw to any SkCanvas.
drawable.update(deltaTime);
renderer.render(canvas, drawable);
```

`update` advances the animation state, applies it to the skeleton and computes the world
transform, including physics. `render` walks the resulting draw order and issues the Skia
calls. Coordinates are y-down, matching the screen and the CanvasKit runtime.

### Driving it from a component

The snippet below is the shape we expect to use — recording an `SkPicture` on the JS
thread each frame and letting Skia composite it. Unlike the rendering itself, **this
wiring has not been run on a device yet**, so treat it as a sketch rather than a
supported API:

```tsx
import { Canvas, Picture, createPicture } from "@shopify/react-native-skia";

const picture = createPicture((canvas) => {
	drawable.update(deltaTime);
	renderer.render(canvas, drawable);
}, { width, height });

return (
	<Canvas style={{ flex: 1 }}>
		<Picture picture={picture} />
	</Canvas>
);
```

## API

| Export | Description |
| --- | --- |
| `loadTextureAtlas(atlasFile, readFile)` | Loads a `TextureAtlas` and decodes each page image into an `SkImage`. |
| `loadSkeletonData(skeletonFile, atlas, readFile, scale?)` | Loads `.json` or `.skel` skeleton data, resolving attachments against the atlas. |
| `SkeletonDrawable` | Pairs a `Skeleton` with an `AnimationState`; `update(dt, physics?)` advances both. |
| `SkeletonRenderer` | `render(canvas, skeletonOrDrawable)` draws to an `SkCanvas`. `dispose()` frees cached color filters. |
| everything from `spine-core` | Re-exported, so there is no second Spine import. |

### Differences from `@esotericsoftware/spine-canvaskit`

- **No `CanvasKit` argument.** `Skia` is a module singleton in react-native-skia, so the
  leading `ck` parameter that the CanvasKit runtime takes is gone from
  `loadTextureAtlas`, `loadSkeletonData` and `new SkeletonRenderer()`.
- **Tinting is applied to the paint, not per vertex.** Output is identical; see
  [How the renderer works](#how-the-renderer-works).
- **Two-color tinting (`darkColor`) is not supported.** It needs a custom shader. The
  CanvasKit runtime ignores it too, so this is parity, not a regression.
- **`BlendMode.Multiply` maps to `SrcOver`**, matching the CanvasKit runtime exactly
  rather than being more correct. Deliberate, so output does not drift from the reference.

## How the renderer works

`spine-core`'s `SkeletonRendererCore` does the heavy lifting for every official runtime:
it walks the draw order, handles region and mesh attachments, applies clipping, and emits
batched draw commands as typed arrays. This library only translates those commands into
Skia calls — but two properties of react-native-skia shape how:

**Vertices are pooled objects.** `Skia.MakeVertices` takes `SkPoint[]`, not the flat
`Float32Array` that CanvasKit accepts, so positions and UVs are written into pools of
recycled `{x, y}` objects that only ever grow. Steady-state rendering allocates nothing.
UV scaling to pixel space happens during the copy, leaving `spine-core`'s own buffers
untouched.

**Color rides on the paint.** Every command `SkeletonRendererCore` emits is
color-uniform — each slot writes one color to all its vertices, and commands only batch
together when their colors match. So instead of uploading a color per vertex, the tint
becomes a cached `ColorFilter.MakeBlend(color, Modulate)`, and opaque white skips the
filter entirely. Roughly a third less data crossing into Skia per frame, for
bit-identical output.

Textures cache one paint per blend mode, each carrying a clamped, linearly-filtered image
shader, so no paint or shader is constructed while rendering.

## Testing

The renderer is checked against the official CanvasKit runtime by rendering the same
skeleton twice on one CanvasKit instance — once through this library over
react-native-skia's web backend, once through `@esotericsoftware/spine-canvaskit` — and
diffing the pixels. Same `spine-core`, same deltas, same surface size, so any difference
is attributable to the draw step.

```sh
npm run test:setup     # copies CanvasKit from node_modules, fetches Spine example assets
npm run test:pixels    # headless: renders, diffs, writes images to test/out/
npm run test:web       # serves test.html: live side-by-side with an amplified diff
```

Verified against react-native-skia 2.2.12 and 2.9.1 — the two ends of the supported peer
range — and also 2.11.0, each with the CanvasKit version that release ships. Identical
result in every case:

| case | max channel diff | differing pixels |
| --- | --- | --- |
| spineboy | 0 | 0 / 262144 |
| spineboy tinted | 0 | 0 / 262144 |
| raptor (meshes) | 0 | 0 / 262144 |
| snowglobe (clipping, 3-page atlas) | 0 | 0 / 262144 |
| snowglobe tinted (clipping) | 0 | 0 / 262144 |

Frames 1, 10, 30 and 60 are compared per case, and the harness asserts the surfaces are
non-blank and reports skeleton coverage, so a passing diff cannot be two empty canvases.

Additive and screen blend modes, and color-filter cache eviction, were verified with a
second harness that diffs draw-call arguments — positions, UVs, indices, blend modes,
antialiasing state and tints, one call at a time — rather than pixels. That one is not
committed here, so the coverage it provides is not reproducible from this repository.

The Spine example skeletons are licensed material and are fetched rather than committed,
which is what `test:setup` is for.

## Performance: the open question

Every measurement above is about correctness. The cost that decides whether this approach
is viable is per-frame vertex marshalling on a device, and it is still unmeasured:
`Skia.MakeVertices` reads `SkPoint[]` element by element across JSI in C++, whereas the
browser path used for testing flattens the same arrays in JavaScript. Entirely different
cost profiles.

For scale, the test skeletons emit 276–811 vertices and 1–18 draw calls per frame. If the
pooled-object path proves too slow on real hardware, the fallbacks are, cheapest first:
`drawImageRect` with a per-slot matrix for skeletons that use no mesh attachments, or a
small native module exposing a typed-array `MakeVertices`.

## License and attribution

This is a derivative work of the Spine Runtimes and is covered by the [Spine Runtimes
License Agreement](LICENSE), which is **not** an open-source license. Two consequences
worth knowing before distributing anything built with it:

- Every user of a product including this code must hold their own
  [Spine Editor license](http://esotericsoftware.com/spine-editor-license).
- Redistribution in any form must include the license and Esoteric Software's copyright
  notice, unaltered.

`@esotericsoftware/spine-core` and `@esotericsoftware/spine-canvaskit` are
Copyright (c) 2013-2025, Esoteric Software LLC. The loaders and `SkeletonDrawable` here
are adapted closely from the CanvasKit runtime.

Original contribution in this repository, Copyright (c) 2026 Webtoon Today: the Skia
draw step — pooled vertex marshalling, the uniform-color tint hoisted onto a cached
color filter, and the per-blend-mode paint cache — together with the pixel comparison
harness under [`test/`](test/).
