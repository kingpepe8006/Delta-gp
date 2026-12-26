import * as THREE from 'three';
import { MAPS, loadMap } from './tracks/registry.js';
import { Track } from './tracks/track.js';
import { buildWorld } from './tracks/builder.js';
import { Session, MODES, clearRecords, fmtTime } from './physics/timing.js';
import { PRESETS } from './config/presets.js';
import { DEFAULTS } from './config/defaults.js';
import { store } from './store/gameStore.js';
import { createRenderer } from './scene/renderer.js';
import { loadTextures } from './scene/materials.js';
import { CameraRig, CAMERAS } from './scene/cameraRig.js';
import { createGarage, poseCar } from './cars/carBuilder.js';
import { createSkids } from './effects/skids.js';
import { idealLine } from './tracks/idealLine.js';
import { createRacingLine } from './scene/racingLine.js';
import { createAudio } from './audio/audioBus.js';
import { createInput } from './ui/touchControls.js';
import { progress, paintFrame } from './ui/loading.js';
import { buildSettings } from './ui/settings.js';
import { createHud } from './ui/hud.js';
import * as ui from './ui/menu.js';

const STEP = 1 / 120;
const $ = (id) => document.getElementById(id);
const { settings, mapId } = store;
const persist = () => store.persist();
const preset = PRESETS[settings.quality];

async function boot() {
  const circuit = MAPS.find((m) => m.id === mapId);
  $('loading').style.backgroundImage = `linear-gradient(180deg,rgba(7,10,18,.1),rgba(7,10,18,.94)),url('${circuit.banner}')`;
  const scene = new THREE.Scene();
  let hide = () => {};
  const view = createRenderer($('gl'), preset, settings, () => hide());
  const { renderer, camera, resize } = view;

  progress(0.05, 'Loading textures…');
  const tex = await loadTextures(preset.textures, (p) => progress(0.05 + p * 0.3));
  progress(0.4, `Surveying ${circuit.city}…`);
  const data = await loadMap(mapId, preset.textures);
  const track = new Track(data);
  progress(0.55, 'Building the city…');
  await paintFrame();
  const world = buildWorld(scene, track, data, tex, settings, preset);
  progress(0.8, 'Preparing the cars…');
  await paintFrame();
  const garage = createGarage(renderer, scene, camera, settings.time === 'night');
  garage.setLivery(settings.livery);
  const colors = garage.colors.filter((_, i) => i !== settings.livery);
  const rivals = Array.from({ length: 11 }, (_, i) => garage.rival(i < 7 ? colors[i] : new THREE.Color(colors[i - 7]).offsetHSL(0.04, -0.15, 0.2).getHex()));
  const ghosts = { best: garage.rival(0x35c8ff, true), last: garage.rival(0xffa23a, true) };
  const skids = createSkids(scene);
  let racingLine = null; // worked out the first time Practice is opened
  const rig = new CameraRig(camera);
  const audio = createAudio();
  audio.setLevels(settings);
  const hud = createHud(track);
  const laps = MAPS.find((m) => m.id === mapId).laps;

  let menuAngle = 0.6, accumulator = 0, clockTime = 0, finishDelay = 0;
  const showcase = { x: 0, z: 0, y: 0, heading: 0 };
  const applyControls = () => {
    document.body.classList.toggle('manual', settings.manual);
    document.body.classList.toggle('slider', settings.steering === 'slider');
    document.body.classList.toggle('tilt', settings.steering === 'tilt');
  };
  applyControls();

  const input = createInput(settings, {
    camera: () => { if (store.phase === 'drive') { settings.camera = (settings.camera + 1) % CAMERAS.length; persist(); hud.banner(CAMERAS[settings.camera], 1); } },
    pause: () => (store.phase === 'drive' ? pause() : store.phase === 'pause' && resume()),
    reset: () => { if (store.phase === 'drive' && store.session.racing && !store.session.finished) { store.session.rescue(); rig.snap(); } },
  });

  const built = { quality: settings.quality, time: settings.time };
  const hideCars = () => { [...rivals, ghosts.best, ghosts.last].forEach((c) => { c.root.visible = false; }); };
  function toMenu() {
    // graphics changes made mid-session are applied by rebuilding the world on the way out
    if (settings.quality !== built.quality || settings.time !== built.time) { location.reload(); return; }
    store.phase = 'menu'; store.session = null;
    hideCars(); skids.clear(); audio.silence(); input.clear();
    if (racingLine) racingLine.visible = false;
    const f = track.at(-14, 0);
    Object.assign(showcase, { x: f.x, y: f.y, z: f.z, heading: f.heading });
    garage.hero.root.position.set(f.x, f.y + 0.02, f.z);
    garage.hero.root.rotation.set(0, f.heading, 0);
    world.setStartLights(0, false);
    ui.showScreen('menu');
  }
  function start(mode) {
    audio.init(); audio.resume();
    store.session = new Session(track, mapId, mode, settings, laps);
    store.phase = 'drive'; accumulator = 0; finishDelay = 0;
    if (mode === 'practice') racingLine ??= createRacingLine(scene, track, idealLine(track));
    if (racingLine) racingLine.visible = mode === 'practice';
    hideCars(); skids.clear(); rig.snap(); input.clear(); input.calibrate(); hud.reset();
    store.session.ai.forEach((_, i) => { rivals[i].root.visible = true; });
    ui.showScreen('hud');
    const hasGhost = !!store.session.ghost.best;
    if (mode === 'ghost') hud.banner(hasGhost ? 'Blue: your best lap\nOrange: your last lap' : 'Set a lap — it becomes your ghost', 3);
    else if (mode !== 'race') hud.banner(MODES[mode].name, 1.6);
    world.setStartLights(0, mode !== 'race');
  }
  function pause() { if (store.phase !== 'drive') return; store.phase = 'pause'; audio.suspend(); input.clear(); ui.showScreen('pause'); }
  function resume() { store.phase = 'drive'; audio.resume(); ui.showScreen('hud'); ui.overlay('settings', false); }

  const actions = {
    start,
    click: () => { audio.init(); if (store.phase !== 'pause') audio.resume(); audio.click(); },
    map: (id) => { store.selectMap(id); location.reload(); },
    set: (key, value) => {
      if (settings[key] === value) return;
      settings[key] = value; persist();
      if (key === 'livery') garage.setLivery(value);
      if (key === 'time') location.reload();
    },
    settings: () => { buildSettings(settings, change); ui.overlay('settings', true); },
    records: () => ui.showRecords(mapId),
    close: () => {
      ui.overlay('settings', false); ui.overlay('records', false);
      if (store.phase === 'menu' && (built.quality !== settings.quality || built.time !== settings.time)) location.reload();
    },
    defaults: () => { Object.assign(settings, DEFAULTS); persist(); buildSettings(settings, change); applyControls(); audio.setLevels(settings); garage.setLivery(settings.livery); resize(); },
    clearrec: () => { clearRecords(mapId); ui.showRecords(mapId); },
    resume,
    restart: () => start(store.session.mode),
    quit: toMenu,
  };
  function change(key, value) {
    settings[key] = value; persist(); applyControls(); audio.setLevels(settings);
    if (key === 'resScale') view.resetScale();
    if (key === 'steering' && value === 'tilt') input.calibrate();
  }
  ui.buildMenu(settings, mapId, actions);

  function handle(e) {
    if (e.type === 'light') { hud.lights(e.n); world.setStartLights(e.n, false); audio.beep(false); }
    else if (e.type === 'go') { hud.lights(0); world.setStartLights(0, true); audio.beep(true); hud.banner('GO!', 1); input.buzz(60); }
    else if (e.type === 'sector') { if (e.ref !== undefined) hud.banner(`S${e.n}  ${e.time - e.ref > 0 ? '+' : '−'}${Math.abs(e.time - e.ref).toFixed(2)}`, 1.4); }
    else if (e.type === 'lap') { audio.chime(e.best); hud.banner(`${e.best ? 'NEW BEST LAP\n' : ''}${fmtTime(e.time)}`, 2.4); }
    else if (e.type === 'finish') { finishDelay = 2.6; hud.banner(`FINISH\nP${e.pos}`, 2.6); }
  }

  const pose = {};
  function frame(dt) {
    clockTime += dt;
    const hero = garage.hero;
    let params = { steerRad: 0, speedKmh: 0, brakeGlow: 0, smBlend: 0, smokeEnabled: false, camera };
    if (store.phase === 'menu') {
      menuAngle += dt * 0.16;
      const r = 7.4;
      camera.position.set(showcase.x + Math.sin(menuAngle) * r, showcase.y + 1.9 + Math.sin(menuAngle * 0.7) * 0.5, showcase.z + Math.cos(menuAngle) * r);
      camera.lookAt(showcase.x, showcase.y + 0.45, showcase.z);
      if (camera.fov !== 46 || camera.view?.enabled) { camera.fov = 46; camera.clearViewOffset(); camera.updateProjectionMatrix(); }
    } else if (store.session) {
      const p = store.session.player;
      if (store.phase === 'drive') {
        const controls = input.read();
        accumulator = Math.min(accumulator + dt, 0.1);
        const gear = p.gear;
        let impact = 0, scrape = false;
        while (accumulator >= STEP) {
          store.session.step(STEP, controls, settings);
          controls.shiftUp = controls.shiftDown = false;
          impact = Math.max(impact, p.impact); scrape ||= p.scrape;
          accumulator -= STEP;
        }
        p.impact = impact; p.scrape = scrape;
        while (store.session.events.length) handle(store.session.events.shift());
        if (impact > 4) { audio.thud(impact); input.buzz(Math.min(90, impact * 4)); hero.triggerSparkBurst(); }
        if (p.gear !== gear && p.v > 5) audio.shift();
        audio.drive(p, true);
        skids.update(p, p.squeal > 0.35 || (p.braking > 0.9 && p.v > 30));
        rig.update(dt, track, p, settings.camera, controls.lookBack, settings, impact);
        const dots = [];
        store.session.ai.forEach((a, i) => { dots.push([a.x, a.z, '#8fa6c8', 4]); poseCar(rivals[i].root, track, a, a.s); });
        if (store.session.mode === 'ghost') {
          for (const kind of ['best', 'last']) {
            const run = store.session.ghost[kind], car = ghosts[kind];
            const g = !(kind === 'last' && store.session.ghost.last?.t === store.session.ghost.best?.t) && store.session.ghostPose(run, pose);
            car.root.visible = !!g;
            if (g) {
              poseCar(car.root, track, g, track.locate(g.x, g.z).s);
              // fade out of the way when overlapping the player
              car.root.visible = Math.hypot(g.x - p.x, g.z - p.z) > 2.2;
              dots.push([g.x, g.z, kind === 'best' ? '#35c8ff' : '#ffa23a', 5]);
            }
          }
        }
        dots.push([p.x, p.z, '#ff2a45', 6]);
        hud.update(dt, store.session, settings, dots);
        if (finishDelay > 0 && (finishDelay -= dt) <= 0) { store.phase = 'results'; audio.silence(); ui.showResults(store.session.results, store.session.clock); }
      }
      poseCar(hero.root, track, p, p.s);
      hero.root.rotation.y += p.slip;
      params = { steerRad: -p.steer * 0.32, speedKmh: Math.abs(p.v) * 3.6, brakeGlow: p.braking > 0.2 && p.v > 20 ? p.braking : 0, smBlend: p.drsOpen ? 1 : 0, smokeEnabled: p.squeal > 0.45, camera };
    }
    if (store.phase !== 'pause') hero.update(dt, clockTime, params);
    world.update(dt, camera);
    renderer.render(scene, camera);
  }

  // FPS-capped loop with adaptive resolution
  let last = 0, running = true;
  function loop(now) {
    if (!running) return;
    requestAnimationFrame(loop);
    const cap = store.phase === 'drive' ? settings.fps : 30;
    if (last && now - last < 1000 / cap - 3) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / cap;
    last = now;
    if (store.phase === 'drive') view.adapt(dt, settings.fps);
    frame(dt);
  }

  // Android lifecycle: stop rendering and sound in the background
  hide = () => { if (!running) return; pause(); running = false; audio.suspend(); };
  const show = () => { if (running) return; running = true; last = 0; if (store.phase !== 'pause') audio.resume(); requestAnimationFrame(loop); };
  document.addEventListener('visibilitychange', () => (document.hidden ? hide() : show()));
  window.addEventListener('pagehide', hide);
  window.__lifecycle = { hide, show };
  window.__onBack = () => {
    if ($('settings').classList.contains('on') || $('records').classList.contains('on')) { actions.close(); return true; }
    if (store.phase === 'drive') { pause(); return true; }
    if (store.phase === 'pause') { resume(); return true; }
    if (store.phase === 'results') { toMenu(); return true; }
    return false;
  };

  progress(0.93, 'Warming up shaders…');
  await paintFrame();
  toMenu();
  renderer.compile(scene, camera);
  ui.overlay('loading', false);
  window.__game = { get session() { return store.session; }, get state() { return store.phase; }, track, renderer, scene, camera, start, settings, frame, world };
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  console.error(err);
  $('loading').classList.add('on');
  $('loadtext').textContent = `Could not start the game: ${err.message}`;
});
