import * as THREE from 'three';

/** WebGL2 renderer with a DPR x resolution-scale cap, adaptive resolution and context-loss recovery. */
export function createRenderer(canvas, preset, settings, onLost) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: preset.aa, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.25, preset.view * 2.4);
  let adaptive = 1, time = 0, frames = 0;
  const resize = () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.dpr) * settings.resScale * adaptive);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onLost(); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  resize();
  return {
    renderer,
    camera,
    resize,
    resetScale() { adaptive = 1; resize(); },
    /** Lower the resolution when frames run long, raise it again when there is headroom. */
    adapt(dt, fps) {
      time += dt;
      if (++frames < 90) return;
      const avg = time / frames, target = 1 / fps;
      const next = avg > target * 1.3 ? Math.max(0.6, adaptive - 0.1) : avg < target * 1.08 ? Math.min(1, adaptive + 0.05) : adaptive;
      if (next !== adaptive) { adaptive = next; resize(); }
      frames = 0; time = 0;
    },
  };
}
