#!/usr/bin/env node
'use strict';
/* DP-4 MCP stdio server: newline-delimited JSON-RPC 2.0, zero dependencies. */
const fs = require('fs');
const core = require('./core');

const TOOLS = [
  { name: 'dp4_demo_scene', description: 'Build the built-in synthetic demo scene and return its stats (no files needed).',
    inputSchema: { type: 'object', properties: { stride: { type: 'number' }, depthScale: { type: 'number' } } } },
  { name: 'dp4_scene_stats', description: 'Stats for a scene built from a PPM picture and optional PGM depth map (heuristic depth when omitted).',
    inputSchema: { type: 'object', required: ['picture'], properties: {
      picture: { type: 'string' }, depth: { type: 'string' },
      estimate: { type: 'string', enum: ['blend', 'luminance', 'horizon', 'focus'] },
      stride: { type: 'number' }, depthScale: { type: 'number' }, invert: { type: 'boolean' } } } },
  { name: 'dp4_convert', description: 'Convert a PPM picture (+ optional PGM depth) to an HTML/PLY/OBJ/JSON 3D scene file.',
    inputSchema: { type: 'object', required: ['picture', 'out'], properties: {
      picture: { type: 'string' }, depth: { type: 'string' }, out: { type: 'string' },
      format: { type: 'string', enum: ['html', 'ply', 'obj', 'json'] },
      estimate: { type: 'string' }, stride: { type: 'number' }, depthScale: { type: 'number' },
      invert: { type: 'boolean' }, title: { type: 'string' } } } },
  { name: 'dp4_estimate_depth', description: 'Estimate a depth map (PGM, bright = near) from a PPM picture with photographic heuristics.',
    inputSchema: { type: 'object', required: ['picture', 'out'], properties: {
      picture: { type: 'string' }, out: { type: 'string' },
      mode: { type: 'string', enum: ['blend', 'luminance', 'horizon', 'focus'] }, invert: { type: 'boolean' } } } }
];

function buildFrom(a) {
  const image = core.parseNetpbm(fs.readFileSync(a.picture));
  const depth = a.depth ? core.parseNetpbm(fs.readFileSync(a.depth))
    : core.estimateDepth(image, { mode: a.estimate || 'blend', invert: !!a.invert });
  return core.buildScene(image, depth, {
    stride: a.stride, depthScale: a.depthScale, invert: !!a.invert && !!a.depth
  });
}

function callTool(name, a) {
  a = a || {};
  if (name === 'dp4_demo_scene') {
    const d = core.syntheticDemo(128, 84);
    const scene = core.buildScene(d.image, d.depth, { stride: a.stride, depthScale: a.depthScale });
    return core.sceneStats(scene);
  }
  if (name === 'dp4_scene_stats') return core.sceneStats(buildFrom(a));
  if (name === 'dp4_convert') {
    const scene = buildFrom(a);
    const format = a.format || 'html';
    const content = format === 'ply' ? core.toPLY(scene)
      : format === 'obj' ? core.toOBJ(scene)
      : format === 'json' ? core.sceneToJSON(scene) + '\n'
      : core.toStandaloneHTML(scene, a.title || 'DP-4 scene');
    fs.writeFileSync(a.out, content);
    return { wrote: a.out, format, bytes: Buffer.byteLength(content), ...core.sceneStats(scene) };
  }
  if (name === 'dp4_estimate_depth') {
    const image = core.parseNetpbm(fs.readFileSync(a.picture));
    const depth = core.estimateDepth(image, { mode: a.mode || 'blend', invert: !!a.invert });
    fs.writeFileSync(a.out, core.encodeNetpbm(depth));
    return { wrote: a.out, width: depth.width, height: depth.height, note: 'bright = near; heuristic estimate, not a learned model' };
  }
  throw new Error('unknown tool: ' + name);
}

function handle(msg) {
  if (msg.method === 'initialize') {
    return { protocolVersion: '2024-11-05', capabilities: { tools: {} },
      serverInfo: { name: 'dp4', version: '1.0.0' } };
  }
  if (msg.method === 'tools/list') return { tools: TOOLS };
  if (msg.method === 'tools/call') {
    const result = callTool(msg.params.name, msg.params.arguments);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
  if (msg.method === 'ping') return {};
  throw new Error('method not found: ' + msg.method);
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) { continue; }
      if (msg.id == null) continue; // notification
      try {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: handle(msg) }) + '\n');
      } catch (e) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id,
          error: { code: -32603, message: e.message } }) + '\n');
      }
    }
  });
}
module.exports = { TOOLS, callTool, handle };
