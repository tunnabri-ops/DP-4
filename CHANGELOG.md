# Changelog

## 1.0.0 — 2026-12-09
- Picture + depth map → coloured point cloud + grid mesh with
  depth-discontinuity face cutting and per-point normals.
- Heuristic depth estimation (blend/horizon/luminance/focus) when no
  depth map is supplied, with limits stated in the README.
- Web studio (any browser image format, orbit/zoom, auto-orbit,
  HTML/PLY/OBJ/JSON downloads), CLI (`demo/convert/estimate/info/serve`),
  standalone HTML export, MCP stdio server (4 tools).
- Zero dependencies; Node 18+; `node --test` suite.
