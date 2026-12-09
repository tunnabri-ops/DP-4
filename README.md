# DP-4 — picture + depth → orbitable 3D scene

Turn a picture into a small 3D scene you can orbit, zoom, and export.
Give DP-4 a **depth map** (from any depth-estimation model) for real
geometry, or let it estimate depth with photographic heuristics for an
instant parallax effect. Zero dependencies, no uploads, no API keys —
everything runs locally in Node or in your browser.

![status](https://img.shields.io/badge/dependencies-0-brightgreen) ![license](https://img.shields.io/badge/license-MIT-blue)

## Quick start

```sh
# Web studio (drag & drop PNG/JPG/WebP + optional depth map)
node src/cli.js serve            # http://localhost:4174

# Instant demo scene as one self-contained HTML file
node src/cli.js demo --out scene.html

# Your own picture (CLI takes PPM/PGM; the web studio takes any image)
node src/cli.js convert picture.ppm --depth depth.pgm --out scene.html
node src/cli.js convert picture.ppm --out model.ply      # PLY with normals + colours
node src/cli.js convert picture.ppm --out model.obj      # OBJ with vertex colours
node src/cli.js estimate picture.ppm --out depth.pgm     # heuristic depth map
node src/cli.js info picture.ppm --depth depth.pgm       # JSON stats
```

Requires Node.js 18+. There is nothing to install.

## How it works

1. **Depth** — a grayscale map where bright = near (invert with `--invert`
   if yours is the other way round). Depth maps from MiDaS, Depth Anything,
   phone portrait mode, or AI image tools all fit this shape.
2. **Scene** — every sampled pixel becomes a coloured 3D point
   (`x` right, `y` up, `z` toward you), connected into a grid mesh.
   Faces that would stretch across a depth jump are cut, so foreground
   objects don't smear rubber sheets into the background. Per-point
   normals are computed from neighbours.
3. **Orbit** — the web studio and the exported HTML render with a
   painter's-algorithm canvas renderer: drag to orbit, scroll to zoom,
   optional slow auto-orbit.

### No depth map? Heuristic estimate

`--estimate blend|horizon|luminance|focus` guesses depth from the picture
itself: things low in the frame, bright, and near the centre are treated
as nearer, then smoothed. **Honest limit:** this is a photographic
heuristic, not a learned model and not measured geometry. It looks good
as parallax; it will not reconstruct a room. For accuracy, supply a real
depth map — DP-4 is built to consume one.

## Exports

| Format | Contents |
|---|---|
| `html` | One self-contained file: embedded points, orbit/zoom viewer, no external requests |
| `ply` | ASCII PLY: position, normal, RGB per vertex + triangle faces |
| `obj` | Wavefront OBJ: vertex colours, normals, faces |
| `json` | `dp4-scene` document (points + faces) for your own tooling |

Options: `--stride N` (sample every Nth pixel), `--scale N` (depth
strength), `--cut N` (depth-jump face cut, 0–1), `--invert`, `--title`.

## Library use

```js
const dp4 = require('./src/core');
const image = dp4.parseNetpbm(fs.readFileSync('picture.ppm'));
const depth = dp4.parseNetpbm(fs.readFileSync('depth.pgm'));
const scene = dp4.buildScene(image, depth, { stride: 2, depthScale: 0.6 });
fs.writeFileSync('scene.ply', dp4.toPLY(scene));
console.log(dp4.sceneStats(scene));
```

`src/core.js` also loads in the browser as `window.DP4` — that is how the
web studio in `public/` works, accepting any image format the browser can
decode and resampling a mismatched depth map to fit.

## MCP server (for AI agents)

```sh
node src/mcp.js   # stdio JSON-RPC
```

Tools: `dp4_demo_scene`, `dp4_scene_stats`, `dp4_convert`,
`dp4_estimate_depth`. See `SKILL.md` for agent-facing notes.

## Examples

`examples/` holds a tiny synthetic picture + depth pair
(`demo.ppm`, `demo-depth.pgm`) so the CLI chain works offline:

```sh
node src/cli.js convert examples/demo.ppm --depth examples/demo-depth.pgm --out scene.html
```

## Tests

```sh
npm test   # node:test, no dependencies
```

## Limits, stated plainly

- CLI input is PPM/PGM only (trivially convertible, zero-dependency);
  use the web studio for PNG/JPG/WebP.
- Heuristic depth is an effect, not reconstruction (see above).
- The renderer is canvas 2D points, not WebGL: scenes are sampled
  (default stride 2 in the studio) to stay smooth.
- One picture = one viewpoint. Occluded surfaces behind foreground
  objects do not exist in the data and are not invented.

## Inspired by

The idea of turning a picture plus its generated depth/normal maps into
an orbitable scene, as in
[xikhar/playbanana3](https://github.com/xikhar/playbanana3).
DP-4 is an original implementation with its own code, name, and design;
it needs no AI service or key.

## License

MIT — see `LICENSE`.
