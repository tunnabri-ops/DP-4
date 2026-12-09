'use strict';
(function () {
  const $ = id => document.getElementById(id);
  const canvas = $('view'), ctx = canvas.getContext('2d');
  let picture = null, depthMap = null, scene = null;
  let yaw = 0.5, pitch = 0.25, zoom = 1, drag = null;

  function status(msg) { $('status').textContent = msg; }

  function rebuild() {
    if (!picture) return;
    const depth = depthMap || DP4.estimateDepth(picture, { mode: $('estimateMode').value });
    scene = DP4.buildScene(picture, depth, {
      stride: Number($('stride').value),
      depthScale: Number($('depthScale').value),
      invert: $('invert').checked
    });
    const s = DP4.sceneStats(scene);
    status(s.points.toLocaleString() + ' points · ' + s.faces.toLocaleString() + ' faces' +
      (depthMap ? ' · using your depth map' : ' · estimated depth (' + $('estimateMode').value + ')') +
      ' — drag to orbit, scroll to zoom.');
    draw();
  }

  function draw() {
    if (!scene) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    const projected = DP4.projectScene(scene, { yaw, pitch, zoom },
      { width: canvas.width, height: canvas.height });
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const base = Math.max(1.6, Math.min(canvas.width, canvas.height) / (scene.cols * 1.15));
    for (const q of projected) {
      const size = base * q.size;
      ctx.fillStyle = 'rgb(' + q.r + ',' + q.g + ',' + q.b + ')';
      ctx.fillRect(q.sx - size / 2, q.sy - size / 2, size, size);
    }
  }

  function loadDemo() {
    const d = DP4.syntheticDemo(160, 104);
    picture = d.image; depthMap = d.depth;
    rebuild();
  }

  function fileToImage(file, grayscale) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const maxW = 220;
        const scale = Math.min(1, maxW / img.naturalWidth);
        const w = Math.max(2, Math.round(img.naturalWidth * scale));
        const h = Math.max(2, Math.round(img.naturalHeight * scale));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
        const raw = g.getImageData(0, 0, w, h).data;
        URL.revokeObjectURL(url);
        if (grayscale) {
          const data = new Uint8ClampedArray(w * h);
          for (let i = 0; i < w * h; i++) data[i] = Math.round(0.2126 * raw[i * 4] + 0.7152 * raw[i * 4 + 1] + 0.0722 * raw[i * 4 + 2]);
          resolve({ width: w, height: h, channels: 1, data });
        } else {
          const data = new Uint8ClampedArray(w * h * 3);
          for (let i = 0; i < w * h; i++) { data[i * 3] = raw[i * 4]; data[i * 3 + 1] = raw[i * 4 + 1]; data[i * 3 + 2] = raw[i * 4 + 2]; }
          resolve({ width: w, height: h, channels: 3, data });
        }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('could not read that image')); };
      img.src = url;
    });
  }

  // A depth map must match the picture size: resample by nearest neighbour.
  function fitDepth(depth, target) {
    if (depth.width === target.width && depth.height === target.height) return depth;
    const data = new Uint8ClampedArray(target.width * target.height);
    for (let y = 0; y < target.height; y++) for (let x = 0; x < target.width; x++) {
      const sx = Math.min(depth.width - 1, Math.floor(x * depth.width / target.width));
      const sy = Math.min(depth.height - 1, Math.floor(y * depth.height / target.height));
      data[y * target.width + x] = depth.data[sy * depth.width + sx];
    }
    return { width: target.width, height: target.height, channels: 1, data };
  }

  $('pictureInput').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      picture = await fileToImage(file, false);
      if (depthMap) depthMap = fitDepth(depthMap, picture);
      rebuild();
    } catch (err) { status('Error: ' + err.message); }
  });
  $('depthInput').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = await fileToImage(file, true);
      depthMap = picture ? fitDepth(d, picture) : d;
      rebuild();
    } catch (err) { status('Error: ' + err.message); }
  });
  ['estimateMode', 'stride', 'invert'].forEach(id => $(id).addEventListener('change', rebuild));
  $('depthScale').addEventListener('input', () => {
    $('scaleVal').textContent = Number($('depthScale').value).toFixed(2);
    rebuild();
  });
  $('demoBtn').addEventListener('click', loadDemo);

  document.querySelectorAll('[data-dl]').forEach(btn => btn.addEventListener('click', () => {
    if (!scene) return;
    const kind = btn.dataset.dl;
    const content = kind === 'ply' ? DP4.toPLY(scene)
      : kind === 'obj' ? DP4.toOBJ(scene)
      : kind === 'json' ? DP4.sceneToJSON(scene)
      : DP4.toStandaloneHTML(scene, 'DP-4 scene');
    const blob = new Blob([content], { type: kind === 'html' ? 'text/html' : 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dp4-scene.' + kind;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }));

  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    yaw += (e.clientX - drag[0]) * 0.008;
    pitch = Math.max(-1.45, Math.min(1.45, pitch + (e.clientY - drag[1]) * 0.008));
    drag = [e.clientX, e.clientY];
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    zoom = Math.max(0.3, Math.min(4, zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    draw();
  }, { passive: false });
  window.addEventListener('resize', draw);

  (function tick() {
    if ($('spin').checked && !drag) { yaw += 0.0022; draw(); }
    requestAnimationFrame(tick);
  })();

  loadDemo();
})();
