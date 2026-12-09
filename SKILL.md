# DP-4 skill

Use DP-4 when a user wants a picture turned into an orbitable 3D /
parallax scene, a point cloud, or a PLY/OBJ model from a photo + depth map.

## Routes

- **Web studio**: `node src/cli.js serve` → http://localhost:4174.
  Accepts PNG/JPG/WebP picture + optional depth image, all client-side.
- **CLI**: `node src/cli.js demo|convert|estimate|info|serve`.
  CLI pictures are PPM/PGM (`P2/P3/P5/P6`); convert other formats first
  or use the studio.
- **MCP**: `node src/mcp.js` (stdio). Tools: `dp4_demo_scene`,
  `dp4_scene_stats`, `dp4_convert`, `dp4_estimate_depth`.

## Rules

- Bright = near in a depth map. If the user's map is dark = near, pass
  `--invert` / `invert: true` instead of editing the image.
- Without a depth map, DP-4 estimates one with heuristics
  (`blend|horizon|luminance|focus`). Say plainly that this is a parallax
  effect, not measured geometry; recommend a real depth map for accuracy.
- Keep scenes sampled (`--stride 2` or more for large pictures) so the
  canvas renderer and HTML export stay light.
- Verify exports by reading the stats output (points/faces) — never claim
  a scene was produced without the file existing.
