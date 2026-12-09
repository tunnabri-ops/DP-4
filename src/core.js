'use strict';
/* DP-4 core: picture + depth map -> orbitable 3D point/mesh scene.
   Zero dependencies. Works in Node (require) and the browser (window.DP4). */

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

function checkImage(image, name) {
  name = name || 'image';
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) ||
      image.width < 1 || image.height < 1 || !image.data) {
    throw new Error(name + ' must be {width, height, data} with positive integer size');
  }
  const ch = image.channels || 3;
  if (image.data.length < image.width * image.height * ch) {
    throw new Error(name + ' data is shorter than width*height*channels');
  }
  return ch;
}

/* ---------- Netpbm (PPM/PGM) ---------- */
function parseNetpbm(input) {
  const buf = typeof input === 'string' ? Buffer.from(input, 'latin1')
    : (typeof Buffer !== 'undefined' && Buffer.isBuffer(input) ? input : Buffer.from(input));
  const text = buf.toString('latin1');
  const tokens = [];
  let i = 0;
  while (tokens.length < 4 && i < text.length) {
    const c = text[i];
    if (c === '#') { while (i < text.length && text[i] !== '\n') i++; }
    else if (/\s/.test(c)) i++;
    else { let j = i; while (j < text.length && !/\s/.test(text[j])) j++; tokens.push(text.slice(i, j)); i = j; }
  }
  if (tokens.length < 4) throw new Error('truncated Netpbm header');
  const magic = tokens[0];
  if (!['P2', 'P3', 'P5', 'P6'].includes(magic)) throw new Error('unsupported Netpbm magic: ' + magic);
  const width = parseInt(tokens[1], 10), height = parseInt(tokens[2], 10), maxval = parseInt(tokens[3], 10);
  if (!(width > 0 && height > 0 && maxval > 0 && maxval <= 65535)) throw new Error('invalid Netpbm header values');
  const channels = (magic === 'P3' || magic === 'P6') ? 3 : 1;
  const count = width * height * channels;
  const data = new Uint8ClampedArray(count);
  const scale = 255 / maxval;
  if (magic === 'P2' || magic === 'P3') {
    const nums = text.slice(i).split(/\s+/).filter(Boolean);
    if (nums.length < count) throw new Error('Netpbm pixel data too short: ' + nums.length + ' < ' + count);
    for (let k = 0; k < count; k++) data[k] = Math.round(Number(nums[k]) * scale);
  } else {
    if (i < buf.length && /\s/.test(text[i])) i++; // single whitespace after maxval
    const bytesPer = maxval > 255 ? 2 : 1;
    if (buf.length - i < count * bytesPer) throw new Error('Netpbm binary data too short');
    for (let k = 0; k < count; k++) {
      const v = bytesPer === 2 ? buf.readUInt16BE(i + k * 2) : buf[i + k];
      data[k] = Math.round(v * scale);
    }
  }
  return { width, height, channels, data };
}

function encodeNetpbm(image) {
  const ch = checkImage(image);
  const magic = ch === 3 ? 'P3' : 'P2';
  const lines = [magic, image.width + ' ' + image.height, '255'];
  for (let y = 0; y < image.height; y++) {
    const row = [];
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * ch;
      for (let c = 0; c < ch; c++) row.push(image.data[o + c]);
    }
    lines.push(row.join(' '));
  }
  return lines.join('\n') + '\n';
}

/* ---------- depth estimation (honest heuristics, no AI model) ---------- */
function luminanceAt(image, idx) {
  const ch = image.channels || 3, o = idx * ch;
  if (ch === 1) return image.data[o] / 255;
  return (0.2126 * image.data[o] + 0.7152 * image.data[o + 1] + 0.0722 * image.data[o + 2]) / 255;
}

function boxBlur(values, width, height, passes) {
  let src = Float32Array.from(values);
  for (let p = 0; p < passes; p++) {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < width && yy < height) { sum += src[yy * width + xx]; n++; }
      }
      dst[y * width + x] = sum / n;
    }
    src = dst;
  }
  return src;
}

/**
 * Estimate a 0..1 depth map (1 = nearest) from a picture alone.
 * mode: 'blend' (default) | 'luminance' | 'horizon' | 'focus'
 * These are photographic heuristics, not a learned model: bright, low in
 * frame, and near the centre is treated as nearer. Supply a real depth
 * map (from any depth model) for accurate geometry.
 */
function estimateDepth(image, options) {
  options = options || {};
  checkImage(image);
  const mode = options.mode || 'blend';
  if (!['blend', 'luminance', 'horizon', 'focus'].includes(mode)) throw new Error('unknown estimate mode: ' + mode);
  const { width, height } = image;
  const out = new Float32Array(width * height);
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  const maxR = Math.hypot(cx, cy) || 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const idx = y * width + x;
    const lum = luminanceAt(image, idx);
    const horizon = height === 1 ? 0.5 : y / (height - 1); // foreground sits low
    const focus = 1 - Math.hypot(x - cx, y - cy) / maxR;
    let d;
    if (mode === 'luminance') d = lum;
    else if (mode === 'horizon') d = horizon;
    else if (mode === 'focus') d = focus;
    else d = 0.45 * horizon + 0.3 * lum + 0.25 * focus;
    out[idx] = options.invert ? 1 - d : d;
  }
  const smooth = options.smooth == null ? 2 : options.smooth;
  const blurred = smooth > 0 ? boxBlur(out, width, height, smooth) : out;
  const data = new Uint8ClampedArray(width * height);
  for (let k = 0; k < blurred.length; k++) data[k] = Math.round(clamp(blurred[k], 0, 1) * 255);
  return { width, height, channels: 1, data };
}

/* ---------- scene building ---------- */
/**
 * Build a point cloud + grid mesh. Coordinates: x right, y up, z toward
 * viewer; the picture plane spans roughly [-aspect/2, aspect/2] x [-0.5, 0.5].
 * depth: grayscale image same size as picture (bright = near unless invert).
 * Faces crossing a depth jump larger than cutThreshold (0..1) are dropped,
 * so foreground objects do not stretch rubber sheets into the background.
 */
function buildScene(image, depth, options) {
  options = options || {};
  const ch = checkImage(image);
  if (!depth) depth = estimateDepth(image, options.estimate);
  checkImage(depth, 'depth');
  if (depth.width !== image.width || depth.height !== image.height) {
    throw new Error('depth map size ' + depth.width + 'x' + depth.height +
      ' does not match picture ' + image.width + 'x' + image.height);
  }
  const stride = Math.max(1, Math.floor(options.stride || 1));
  const depthScale = isNum(options.depthScale) ? options.depthScale : 0.6;
  const cut = isNum(options.cutThreshold) ? options.cutThreshold : 0.18;
  const { width, height } = image;
  const cols = Math.ceil(width / stride), rows = Math.ceil(height / stride);
  const aspect = width / height;
  const points = [], depthGrid = [];
  for (let gy = 0; gy < rows; gy++) {
    depthGrid.push([]);
    for (let gx = 0; gx < cols; gx++) {
      const x = Math.min(width - 1, gx * stride), y = Math.min(height - 1, gy * stride);
      const idx = y * width + x;
      let d = luminanceAt(depth, idx);
      if (options.invert) d = 1 - d;
      depthGrid[gy].push(d);
      const o = idx * ch;
      points.push({
        x: (x / Math.max(1, width - 1) - 0.5) * aspect,
        y: 0.5 - y / Math.max(1, height - 1),
        z: (d - 0.5) * depthScale,
        r: image.data[o], g: ch === 1 ? image.data[o] : image.data[o + 1],
        b: ch === 1 ? image.data[o] : image.data[o + 2],
        depth: d
      });
    }
  }
  const faces = [];
  for (let gy = 0; gy < rows - 1; gy++) for (let gx = 0; gx < cols - 1; gx++) {
    const d00 = depthGrid[gy][gx], d10 = depthGrid[gy][gx + 1];
    const d01 = depthGrid[gy + 1][gx], d11 = depthGrid[gy + 1][gx + 1];
    if (Math.max(d00, d10, d01, d11) - Math.min(d00, d10, d01, d11) > cut) continue;
    const a = gy * cols + gx, b = a + 1, c = a + cols, e = c + 1;
    faces.push([a, c, b], [b, c, e]);
  }
  // per-point normals from grid neighbours
  const normals = points.map((p, i) => {
    const gx = i % cols, gy = Math.floor(i / cols);
    const px = points[gy * cols + Math.min(cols - 1, gx + 1)], mx = points[gy * cols + Math.max(0, gx - 1)];
    const py = points[Math.min(rows - 1, gy + 1) * cols + gx], my = points[Math.max(0, gy - 1) * cols + gx];
    const ux = px.x - mx.x, uy = px.y - my.y, uz = px.z - mx.z;
    const vx = py.x - my.x, vy = py.y - my.y, vz = py.z - my.z;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    return { x: nx / len, y: ny / len, z: nz / len };
  });
  return { width, height, cols, rows, stride, depthScale, points, faces, normals };
}

function sceneStats(scene) {
  if (!scene || !Array.isArray(scene.points) || !scene.points.length) throw new Error('scene has no points');
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  let dMin = Infinity, dMax = -Infinity, dSum = 0;
  for (const p of scene.points) {
    for (const a of ['x', 'y', 'z']) { if (p[a] < min[a]) min[a] = p[a]; if (p[a] > max[a]) max[a] = p[a]; }
    if (p.depth < dMin) dMin = p.depth; if (p.depth > dMax) dMax = p.depth; dSum += p.depth;
  }
  return {
    points: scene.points.length, faces: scene.faces ? scene.faces.length : 0,
    cols: scene.cols, rows: scene.rows, bounds: { min, max },
    depth: { min: dMin, max: dMax, mean: dSum / scene.points.length }
  };
}

/* ---------- exporters ---------- */
function fmt(n) { return Number(n.toFixed(6)).toString(); }

function toPLY(scene) {
  const lines = ['ply', 'format ascii 1.0', 'comment generated by DP-4',
    'element vertex ' + scene.points.length,
    'property float x', 'property float y', 'property float z',
    'property float nx', 'property float ny', 'property float nz',
    'property uchar red', 'property uchar green', 'property uchar blue',
    'element face ' + scene.faces.length,
    'property list uchar int vertex_indices', 'end_header'];
  scene.points.forEach((p, i) => {
    const n = scene.normals[i] || { x: 0, y: 0, z: 1 };
    lines.push([fmt(p.x), fmt(p.y), fmt(p.z), fmt(n.x), fmt(n.y), fmt(n.z), p.r, p.g, p.b].join(' '));
  });
  for (const f of scene.faces) lines.push('3 ' + f.join(' '));
  return lines.join('\n') + '\n';
}

function toOBJ(scene) {
  const lines = ['# generated by DP-4'];
  for (const p of scene.points) {
    lines.push('v ' + fmt(p.x) + ' ' + fmt(p.y) + ' ' + fmt(p.z) + ' ' +
      fmt(p.r / 255) + ' ' + fmt(p.g / 255) + ' ' + fmt(p.b / 255));
  }
  scene.normals.forEach(n => lines.push('vn ' + fmt(n.x) + ' ' + fmt(n.y) + ' ' + fmt(n.z)));
  for (const f of scene.faces) lines.push('f ' + f.map(i => (i + 1) + '//' + (i + 1)).join(' '));
  return lines.join('\n') + '\n';
}

function sceneToJSON(scene) {
  return JSON.stringify({
    format: 'dp4-scene', version: 1, width: scene.width, height: scene.height,
    cols: scene.cols, rows: scene.rows, stride: scene.stride, depthScale: scene.depthScale,
    points: scene.points.map(p => [round4(p.x), round4(p.y), round4(p.z), p.r, p.g, p.b, round4(p.depth)]),
    faces: scene.faces
  });
}
function round4(n) { return Math.round(n * 10000) / 10000; }

function sceneFromJSON(text) {
  const o = typeof text === 'string' ? JSON.parse(text) : text;
  if (!o || o.format !== 'dp4-scene' || !Array.isArray(o.points)) throw new Error('not a dp4-scene JSON document');
  const points = o.points.map(a => ({ x: a[0], y: a[1], z: a[2], r: a[3], g: a[4], b: a[5], depth: a[6] }));
  return {
    width: o.width, height: o.height, cols: o.cols, rows: o.rows,
    stride: o.stride, depthScale: o.depthScale, points,
    faces: o.faces || [], normals: points.map(() => ({ x: 0, y: 0, z: 1 }))
  };
}

/* ---------- camera projection (shared by web studio + standalone export) ---------- */
function projectScene(scene, camera, viewport) {
  camera = camera || {}; viewport = viewport || { width: 800, height: 600 };
  const yaw = camera.yaw || 0, pitch = clamp(camera.pitch || 0, -1.45, 1.45);
  const zoom = camera.zoom || 1, dist = camera.distance || 2.2;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const scale = Math.min(viewport.width, viewport.height) * 0.92 * zoom;
  const out = scene.points.map((p, i) => {
    const x1 = p.x * cy + p.z * sy, z1 = -p.x * sy + p.z * cy;
    const y2 = p.y * cp - z1 * sp, z2 = p.y * sp + z1 * cp;
    const persp = dist / Math.max(0.2, dist - z2);
    return {
      i, sx: viewport.width / 2 + x1 * scale * persp,
      sy: viewport.height / 2 - y2 * scale * persp,
      z: z2, size: persp, r: p.r, g: p.g, b: p.b
    };
  });
  out.sort((a, b) => a.z - b.z); // painter's order, far first
  return out;
}

/* ---------- synthetic demo scene (no downloads, always works) ---------- */
function syntheticDemo(width, height) {
  width = width || 96; height = height || 64;
  const img = new Uint8ClampedArray(width * height * 3);
  const dep = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / (width - 1), v = y / (height - 1), idx = y * width + x, o = idx * 3;
    const hill = 0.62 + 0.14 * Math.sin(u * 9.0);
    const sun = Math.hypot(u - 0.74, (v - 0.26) * 1.5) < 0.11;
    const tree = Math.abs(u - 0.3) < 0.035 && v > 0.45 && v < 0.86;
    const canopy = Math.hypot(u - 0.3, (v - 0.4) * 1.5) < 0.13;
    let r, g, b, d;
    if (sun) { r = 250; g = 205; b = 80; d = 0.08; }
    else if (canopy) { r = 46; g = 140; b = 62; d = 0.92; }
    else if (tree) { r = 110; g = 72; b = 40; d = 0.9; }
    else if (v > hill) { const t = (v - hill) / (1 - hill); r = 70 + 60 * t; g = 150 + 40 * t; b = 70; d = 0.45 + 0.5 * t; }
    else { r = 110 + 90 * v; g = 170 + 50 * v; b = 235; d = 0.05 + 0.25 * v; }
    img[o] = r; img[o + 1] = g; img[o + 2] = b; dep[idx] = Math.round(d * 255);
  }
  return {
    image: { width, height, channels: 3, data: img },
    depth: { width, height, channels: 1, data: dep }
  };
}

/* ---------- standalone HTML export ---------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toStandaloneHTML(scene, title) {
  title = escapeHtml(title || 'DP-4 scene');
  const data = JSON.stringify(scene.points.map(p =>
    [round4(p.x), round4(p.y), round4(p.z), p.r, p.g, p.b]));
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
    '<style>body{margin:0;background:#10141c;color:#e8edf5;font-family:system-ui,sans-serif}' +
    'header{padding:12px 16px;display:flex;justify-content:space-between;align-items:center}' +
    'canvas{display:block;width:100vw;height:calc(100vh - 52px);touch-action:none;cursor:grab}' +
    'small{color:#93a3bb}</style></head><body><header><strong>' + title + '</strong>' +
    '<small>drag to orbit · scroll to zoom · made with DP-4</small></header><canvas id="c"></canvas>' +
    '<script>var P=' + data + ';var yaw=0.5,pitch=0.25,zoom=1,drag=null;' +
    'var c=document.getElementById("c"),x=c.getContext("2d");' +
    'function draw(){c.width=c.clientWidth*devicePixelRatio;c.height=c.clientHeight*devicePixelRatio;' +
    'var W=c.width,H=c.height,s=Math.min(W,H)*0.92*zoom,cy=Math.cos(yaw),sy=Math.sin(yaw),' +
    'cp=Math.cos(pitch),sp=Math.sin(pitch),out=[];' +
    'for(var i=0;i<P.length;i++){var p=P[i],x1=p[0]*cy+p[2]*sy,z1=-p[0]*sy+p[2]*cy,' +
    'y2=p[1]*cp-z1*sp,z2=p[1]*sp+z1*cp,pr=2.2/Math.max(0.2,2.2-z2);' +
    'out.push([z2,W/2+x1*s*pr,H/2-y2*s*pr,pr,p[3],p[4],p[5]])}' +
    'out.sort(function(a,b){return a[0]-b[0]});x.fillStyle="#10141c";x.fillRect(0,0,W,H);' +
    'var sz=Math.max(1.4,s/110);for(var j=0;j<out.length;j++){var q=out[j];' +
    'x.fillStyle="rgb("+q[4]+","+q[5]+","+q[6]+")";x.fillRect(q[1]-sz*q[3]/2,q[2]-sz*q[3]/2,sz*q[3],sz*q[3])}}' +
    'c.addEventListener("pointerdown",function(e){drag=[e.clientX,e.clientY];c.setPointerCapture(e.pointerId)});' +
    'c.addEventListener("pointermove",function(e){if(!drag)return;yaw+=(e.clientX-drag[0])*0.008;' +
    'pitch=Math.max(-1.45,Math.min(1.45,pitch+(e.clientY-drag[1])*0.008));drag=[e.clientX,e.clientY];draw()});' +
    'c.addEventListener("pointerup",function(){drag=null});' +
    'c.addEventListener("wheel",function(e){e.preventDefault();zoom=Math.max(0.3,Math.min(4,zoom*(e.deltaY<0?1.1:0.9)));draw()},{passive:false});' +
    'addEventListener("resize",draw);draw();</script></body></html>\n';
}

const api = {
  parseNetpbm, encodeNetpbm, estimateDepth, buildScene, sceneStats,
  toPLY, toOBJ, sceneToJSON, sceneFromJSON, projectScene,
  syntheticDemo, toStandaloneHTML, escapeHtml, boxBlur, luminanceAt
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.DP4 = api;
