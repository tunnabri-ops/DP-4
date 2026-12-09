'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../src/core');
const mcp = require('../src/mcp');
const cli = require('../src/cli');

const tiny = { width: 2, height: 2, channels: 3, data: new Uint8ClampedArray([255,0,0, 0,255,0, 0,0,255, 255,255,255]) };
const tinyDepth = { width: 2, height: 2, channels: 1, data: new Uint8ClampedArray([0, 85, 170, 255]) };

test('parses ASCII PPM with comments', () => {
  const img = core.parseNetpbm('P3\n# hello\n2 1\n255\n255 0 0 0 255 0\n');
  assert.strictEqual(img.width, 2);
  assert.deepStrictEqual([...img.data], [255, 0, 0, 0, 255, 0]);
});

test('parses binary PGM and scales maxval', () => {
  const buf = Buffer.concat([Buffer.from('P5\n2 1\n100\n'), Buffer.from([0, 100])]);
  const img = core.parseNetpbm(buf);
  assert.deepStrictEqual([...img.data], [0, 255]);
});

test('rejects unsupported magic and short data', () => {
  assert.throws(() => core.parseNetpbm('P9\n1 1\n255\n0'), /unsupported/);
  assert.throws(() => core.parseNetpbm('P2\n2 2\n255\n1 2'), /too short/);
});

test('encode/parse round-trip', () => {
  const back = core.parseNetpbm(core.encodeNetpbm(tiny));
  assert.deepStrictEqual([...back.data], [...tiny.data]);
});

test('estimateDepth modes stay in range and differ', () => {
  const d = core.syntheticDemo(24, 16);
  for (const mode of ['blend', 'luminance', 'horizon', 'focus']) {
    const dep = core.estimateDepth(d.image, { mode });
    assert.strictEqual(dep.data.length, 24 * 16);
    assert.ok(dep.data.every(v => v >= 0 && v <= 255));
  }
  assert.throws(() => core.estimateDepth(d.image, { mode: 'magic' }), /unknown estimate mode/);
});

test('horizon estimate: bottom row nearer than top row', () => {
  const img = { width: 4, height: 8, channels: 3, data: new Uint8ClampedArray(4 * 8 * 3).fill(128) };
  const dep = core.estimateDepth(img, { mode: 'horizon', smooth: 0 });
  assert.ok(dep.data[7 * 4] > dep.data[0]);
  const inv = core.estimateDepth(img, { mode: 'horizon', smooth: 0, invert: true });
  assert.ok(inv.data[7 * 4] < inv.data[0]);
});

test('buildScene geometry: near point has larger z, colours kept', () => {
  const scene = core.buildScene(tiny, tinyDepth, { depthScale: 1, cutThreshold: 1 });
  assert.strictEqual(scene.points.length, 4);
  assert.ok(scene.points[3].z > scene.points[0].z);
  assert.strictEqual(scene.points[0].r, 255);
  assert.strictEqual(scene.faces.length, 2);
  assert.ok(Math.abs(Math.hypot(scene.normals[0].x, scene.normals[0].y, scene.normals[0].z) - 1) < 1e-6);
});

test('depth discontinuity cuts faces', () => {
  const scene = core.buildScene(tiny, tinyDepth, { cutThreshold: 0.1 });
  assert.strictEqual(scene.faces.length, 0);
});

test('stride reduces point count', () => {
  const d = core.syntheticDemo(40, 30);
  const full = core.buildScene(d.image, d.depth, { stride: 1 });
  const half = core.buildScene(d.image, d.depth, { stride: 2 });
  assert.ok(half.points.length < full.points.length);
  assert.strictEqual(half.cols, 20);
});

test('mismatched depth size is an error, not silent garbage', () => {
  assert.throws(() => core.buildScene(tiny, { width: 3, height: 3, channels: 1, data: new Uint8ClampedArray(9) }), /does not match/);
});

test('buildScene without depth uses the estimator', () => {
  const scene = core.buildScene(tiny, null);
  assert.strictEqual(scene.points.length, 4);
});

test('sceneStats bounds and depth mean', () => {
  const s = core.sceneStats(core.buildScene(tiny, tinyDepth, { depthScale: 2 }));
  assert.strictEqual(s.points, 4);
  assert.ok(Math.abs(s.depth.mean - 0.5) < 0.01);
  assert.ok(s.bounds.max.z > s.bounds.min.z);
});

test('PLY export has header, vertices and faces', () => {
  const ply = core.toPLY(core.buildScene(tiny, tinyDepth, { cutThreshold: 1 }));
  assert.match(ply, /^ply\nformat ascii 1\.0/);
  assert.match(ply, /element vertex 4/);
  assert.match(ply, /element face 2/);
  assert.match(ply, /\n3 0 2 1\n/);
});

test('OBJ export has vertex colours, normals and faces', () => {
  const obj = core.toOBJ(core.buildScene(tiny, tinyDepth, { cutThreshold: 1 }));
  assert.strictEqual((obj.match(/^v /gm) || []).length, 4);
  assert.strictEqual((obj.match(/^vn /gm) || []).length, 4);
  assert.strictEqual((obj.match(/^f /gm) || []).length, 2);
});

test('JSON scene round-trip', () => {
  const scene = core.buildScene(tiny, tinyDepth, { cutThreshold: 1 });
  const back = core.sceneFromJSON(core.sceneToJSON(scene));
  assert.strictEqual(back.points.length, 4);
  assert.strictEqual(back.faces.length, 2);
  assert.throws(() => core.sceneFromJSON('{"format":"nope"}'), /not a dp4-scene/);
});

test('projection sorts far-to-near and stays finite', () => {
  const d = core.syntheticDemo(30, 20);
  const scene = core.buildScene(d.image, d.depth);
  const out = core.projectScene(scene, { yaw: 0.6, pitch: 0.3 }, { width: 800, height: 600 });
  assert.strictEqual(out.length, scene.points.length);
  for (let i = 1; i < out.length; i++) assert.ok(out[i].z >= out[i - 1].z);
  assert.ok(out.every(q => Number.isFinite(q.sx) && Number.isFinite(q.sy)));
});

test('synthetic demo: tree nearer than sky', () => {
  const d = core.syntheticDemo(96, 64);
  const scene = core.buildScene(d.image, d.depth);
  const s = core.sceneStats(scene);
  assert.ok(s.depth.max > 0.85 && s.depth.min < 0.15);
});

test('standalone HTML embeds points and escapes the title', () => {
  const html = core.toStandaloneHTML(core.buildScene(tiny, tinyDepth), '<b>x</b>');
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /var P=\[\[/);
  assert.doesNotMatch(html, /<title><b>/);
});

test('CLI demo writes a real HTML file; bad command fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp4-'));
  const out = path.join(dir, 'scene.html');
  assert.strictEqual(cli.main(['demo', '--out', out]), 0);
  assert.match(fs.readFileSync(out, 'utf8'), /DP-4/);
  assert.strictEqual(cli.main(['frobnicate']), 1);
  assert.strictEqual(cli.main(['convert']), 1);
});

test('CLI estimate + convert chain with real files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp4-'));
  const d = core.syntheticDemo(20, 14);
  const ppm = path.join(dir, 'pic.ppm'), pgm = path.join(dir, 'depth.pgm'), ply = path.join(dir, 's.ply');
  fs.writeFileSync(ppm, core.encodeNetpbm(d.image));
  assert.strictEqual(cli.main(['estimate', ppm, '--out', pgm]), 0);
  assert.strictEqual(cli.main(['convert', ppm, '--depth', pgm, '--out', ply]), 0);
  assert.match(fs.readFileSync(ply, 'utf8'), /element vertex 280/);
});

test('MCP tools list and demo call', () => {
  assert.strictEqual(mcp.handle({ method: 'tools/list' }).tools.length, 4);
  const res = mcp.handle({ method: 'tools/call', params: { name: 'dp4_demo_scene', arguments: {} } });
  const stats = JSON.parse(res.content[0].text);
  assert.ok(stats.points > 1000);
  assert.throws(() => mcp.callTool('nope', {}), /unknown tool/);
});
