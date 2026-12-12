/**
 * Building inspector: name, type, height, storeys, area. Nothing fabricated.
 * Removed: ULPIN grid (synthesised ID), Underground/Edit dead buttons,
 * AOI stats card with hardcoded counts, demo occupancy/owner/elevation rows.
 */
let containerElement = null;
let onCloseCallback = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function initBuildingPanel(containerEl, onClose) {
  containerElement = containerEl;
  onCloseCallback = onClose;
  renderEmpty();
}

export function updateAOIStats() { /* kept for call-site compatibility; stats card removed */ }

export function renderEmpty() {
  if (!containerElement) return;
  containerElement.innerHTML = `
    <div class="hud-panel aoi-panel-reference">
      <div class="aoi-ref-header">
        <div class="aoi-ref-label">INSPECTOR</div>
        <div class="aoi-ref-title">Aditya University &amp; Kakinada</div>
      </div>
      <div class="aoi-ref-prompt">Click a building to inspect it. Heights are estimated from footprint/levels data.</div>
    </div>
  `;
}

export function showSelectedBuilding(building) {
  if (!containerElement) return;
  if (!building) { renderEmpty(); return; }
  const height = typeof building.height === 'number' ? `${building.height.toFixed(1)} m (estimated)` : 'Not available';
  const area = building.builtUpArea ? `${escapeHtml(building.builtUpArea)} m² (derived)` : 'Not available';
  containerElement.innerHTML = `
    <div class="hud-panel aoi-panel-reference building-detail-active">
      <div class="aoi-nav-bar-split">
        <button class="btn-back-city" id="btn-close-inspector">Close</button>
      </div>
      <div class="bldg-section-header"><span class="bldg-sec-tag">BUILDING</span></div>
      <div class="bldg-active-name">${escapeHtml(building.name || 'Unnamed building')}</div>
      <div class="bldg-attr-list">
        ${building.activeFloor && building.activeFloor !== 'all' ? `
        <div class="attr-item"><span class="a-label">Active floor</span><span class="a-val">Storey ${escapeHtml(building.activeFloor)}</span></div>` : ''}
        <div class="attr-item"><span class="a-label">Use type</span><span class="a-val">${escapeHtml(building.useType || 'Not available')}</span></div>
        <div class="attr-item"><span class="a-label">Height</span><span class="a-val font-bold">${height}</span></div>
        <div class="attr-item"><span class="a-label">Storeys</span><span class="a-val">${escapeHtml(building.levels || 'Not available')}</span></div>
        <div class="attr-item"><span class="a-label">Built-up area</span><span class="a-val">${area}</span></div>
      </div>
    </div>
  `;
  document.getElementById('btn-close-inspector')?.addEventListener('click', () => onCloseCallback?.());
}
