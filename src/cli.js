#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const core = require('./core');

const HELP = `DP-4 — picture + depth map -> orbitable 3D scene

Usage:
  dp4 demo   [--out scene.html] [--format html|ply|obj|json] [--stride N] [--scale N]
  dp4 convert <picture.ppm> [--depth depth.pgm] [--estimate blend|luminance|horizon|focus]
              [--out file] [--format html|ply|obj|json] [--stride N] [--scale N]
              [--cut N] [--invert] [--title "My scene"]
  dp4 estimate <picture.ppm> [--mode blend] [--out depth.pgm] [--invert]
  dp4 info   <picture.ppm> [--depth depth.pgm]
  dp4 serve  [--port 4174]

Pictures/depth for the CLI are PPM/PGM (P2/P3/P5/P6). The web studio
(dp4 serve) accepts any image your browser can open (PNG/JPG/WebP/...).
Without --depth, a photographic heuristic estimates depth; supply a real
depth map from any depth model for accurate geometry.
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'invert') args.invert = true;
      else args[key] = argv[++i];
    } else args._.push(a);
  }
  return args;
}

function readImage(file) { return core.parseNetpbm(fs.readFileSync(file)); }

function sceneFromArgs(args, demo) {
  let image, depth;
  if (demo) { const d = core.syntheticDemo(128, 84); image = d.image; depth = d.depth; }
  else {
    if (!args._[0]) throw new Error('missing picture file (PPM/PGM)');
    image = readImage(args._[0]);
    depth = args.depth ? readImage(args.depth)
      : core.estimateDepth(image, { mode: args.estimate || 'blend', invert: !!args.invert });
  }
  return core.buildScene(image, depth, {
    stride: args.stride ? Number(args.stride) : undefined,
    depthScale: args.scale ? Number(args.scale) : undefined,
    cutThreshold: args.cut ? Number(args.cut) : undefined,
    invert: !!args.invert && !!args.depth
  });
}

function render(scene, format, title) {
  if (format === 'ply') return core.toPLY(scene);
  if (format === 'obj') return core.toOBJ(scene);
  if (format === 'json') return core.sceneToJSON(scene) + '\n';
  if (format === 'html') return core.toStandaloneHTML(scene, title);
  throw new Error('unknown format: ' + format + ' (use html|ply|obj|json)');
}

function writeOut(args, content, defaultName) {
  const out = args.out || defaultName;
  fs.writeFileSync(out, content);
  return out;
}

function serve(port) {
  const root = path.join(__dirname, '..');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const server = http.createServer((req, res) => {
    let url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/') url = '/public/index.html';
    const file = path.normalize(path.join(root, url));
    if (!(file === root || file.startsWith(root + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, () => console.log('DP-4 studio: http://localhost:' + port));
  return server;
}

function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._.shift();
  try {
    if (!cmd || cmd === 'help' || cmd === '--help') { console.log(HELP); return 0; }
    if (cmd === 'demo' || cmd === 'convert') {
      const scene = sceneFromArgs(args, cmd === 'demo');
      const format = args.format || (args.out ? path.extname(args.out).slice(1) : 'html');
      const out = writeOut(args, render(scene, format, args.title || 'DP-4 scene'), 'dp4-scene.' + format);
      const s = core.sceneStats(scene);
      console.log('wrote ' + out + ' — ' + s.points + ' points, ' + s.faces + ' faces');
      return 0;
    }
    if (cmd === 'estimate') {
      if (!args._[0]) throw new Error('missing picture file (PPM/PGM)');
      const depth = core.estimateDepth(readImage(args._[0]), { mode: args.mode || 'blend', invert: !!args.invert });
      const out = writeOut(args, core.encodeNetpbm(depth), 'depth.pgm');
      console.log('wrote ' + out + ' (' + depth.width + 'x' + depth.height + ' estimated depth, bright = near)');
      return 0;
    }
    if (cmd === 'info') {
      const scene = sceneFromArgs(args, false);
      console.log(JSON.stringify(core.sceneStats(scene), null, 2));
      return 0;
    }
    if (cmd === 'serve') { serve(Number(args.port || 4174)); return 0; }
    console.error('unknown command: ' + cmd + '\n\n' + HELP);
    return 1;
  } catch (e) {
    console.error('error: ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, parseArgs, serve };
