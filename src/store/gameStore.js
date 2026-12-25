import { MAPS } from '../tracks/registry.js';
import { loadSettings, saveSettings } from '../config/defaults.js';

let mapId = MAPS[0].id;
try { mapId = MAPS.find((m) => m.id === localStorage.getItem('mgp.map'))?.id ?? mapId; } catch { /* blocked */ }

/** Central game state. phase: 'menu' | 'drive' | 'pause' | 'results'. Mode and lap data live on `session`. */
export const store = {
  settings: loadSettings(),
  mapId,
  phase: 'menu',
  session: null,
  persist() { saveSettings(this.settings); },
  selectMap(id) { try { localStorage.setItem('mgp.map', id); } catch { /* blocked */ } },
};
