/**
 * Layer panel: only controls that are wired to a real layer.
 * Removed dead controls: parcels (invented geometry), floors & units,
 * underground utilities, DEM/terrain, 22A restricted land, building style,
 * tone, sun/shadows, explode, transparency (was inverted), slice, view split.
 */
export function initLayerPanel(containerEl, callbacks = {}) {
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div class="hud-panel left-gis-panel">
      <div class="ref-sec-header">LAYERS</div>
      <div class="ref-checkbox-list">
        <label class="ref-check-label">
          <input type="checkbox" id="check-buildings" checked>
          <span class="checkmark"></span><span class="label-text">Buildings</span>
        </label>
        <label class="ref-check-label">
          <input type="checkbox" id="check-streets" checked>
          <span class="checkmark"></span><span class="label-text">Streets</span>
        </label>
        <label class="ref-check-label">
          <input type="checkbox" id="check-facilities" checked>
          <span class="checkmark"></span><span class="label-text">Hospitals &amp; stations</span>
        </label>
        <label class="ref-check-label">
          <input type="checkbox" id="check-basemap" checked>
          <span class="checkmark"></span><span class="label-text">Basemap (online imagery)</span>
        </label>
      </div>
      <div class="ref-sec-header mt-3">Imagery</div>
      <div class="ref-select-wrap">
        <select class="ref-dropdown" id="select-imagery-ref">
          <option value="esri" selected>Esri World Imagery</option>
          <option value="osm">OpenStreetMap Standard</option>
        </select>
      </div>
    </div>
  `;
  document.getElementById('check-buildings')?.addEventListener('change', (e) => callbacks.onToggleBuildings?.(e.target.checked));
  document.getElementById('check-streets')?.addEventListener('change', (e) => callbacks.onToggleRoads?.(e.target.checked));
  document.getElementById('check-facilities')?.addEventListener('change', (e) => {
    callbacks.onToggleHospitals?.(e.target.checked);
    callbacks.onToggleBusStands?.(e.target.checked);
    callbacks.onToggleRailways?.(e.target.checked);
  });
  document.getElementById('check-basemap')?.addEventListener('change', (e) => callbacks.onToggleImagery?.(e.target.checked));
  document.getElementById('select-imagery-ref')?.addEventListener('change', (e) => callbacks.onSwitchImagery?.(e.target.value));
}
