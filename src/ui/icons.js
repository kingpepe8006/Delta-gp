/** Stroke icons (24×24, currentColor). Inline SVG so no image files are needed. */
const P = {
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  stopwatch: '<circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2.2 2.2M9.5 3h5M12 3v3.5"/>',
  wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/><path d="M3.5 12h6.4M14.1 12h6.4M12 14.6V21"/>',
  ghost: '<path d="M5.5 21V11a6.5 6.5 0 0 1 13 0v10l-2.2-1.8-2.2 1.8-2.3-1.8-2.3 1.8-2.3-1.8z"/><circle cx="9.5" cy="11" r="1.1"/><circle cx="14.5" cy="11" r="1.1"/>',
  trophy: '<path d="M8 4h8v4.5a4 4 0 0 1-8 0z"/><path d="M8 6H4.5v1a3 3 0 0 0 3.5 3M16 6h3.5v1a3 3 0 0 1-3.5 3M12 12.5V16M8.5 20h7M9.5 16h5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  sunset: '<path d="M3 17h18M7 17a5 5 0 0 1 10 0"/><path d="M12 5v3M5.6 9.6l1.5 1.5M18.4 9.6l-1.5 1.5M2.5 21h19"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  rookie: '<path d="M12 4l7 8-7 8-7-8z"/>',
  pro: '<path d="M12 3l8 4.6v9.2L12 21l-8-4.2V7.6z"/>',
  legend: '<path d="M5 6l7 6 7-6M5 13l7 6 7-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="9" stroke-dasharray="3 2.6"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  battery: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10.5v3M7 10v4M10.5 10v4"/>',
  gauge: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l3.5-4.5"/>',
  map: '<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13l-6 2.5-6-2.5-6 2.5z"/><path d="M9 4v13M15 6.5v13"/>',
  camera: '<rect x="3" y="7" width="18" height="12" rx="2"/><circle cx="12" cy="13" r="3"/><path d="M8.5 7l1.5-2.5h4L15.5 7"/>',
  speaker: '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  vibrate: '<rect x="7.5" y="3" width="9" height="18" rx="2"/><path d="M3.5 8.5v7M20.5 8.5v7"/>',
  sliders: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="17" r="2" fill="currentColor"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>',
};
export const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${P[name] ?? ''}</svg>`;
/** Fill every <i data-icon="name"> placeholder under root. */
export function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => { if (!el.firstChild) el.innerHTML = icon(el.dataset.icon); });
}
