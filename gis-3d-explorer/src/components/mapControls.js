/**
 * Map Controls: only working, demo-relevant actions.
 * Removed dead/clutter controls: Orbit, Reset (duplicate of Campus),
 * Regional, 22A (no layer existed), Slice (no action), Zoom +/-.
 */
export function initMapControls(containerEl, actions) {
  containerEl.innerHTML = `
    <div class="floating-controls-bar ref-controls-bar">
      <button class="gis-btn" id="btn-campus-fast" title="Focus on Aditya University (Surampalem)">Aditya Campus</button>
      <button class="gis-btn" id="btn-kakinada-fast" title="Focus on Kakinada City">Kakinada City</button>
      <button class="gis-btn" id="btn-toggle-2d" title="Switch between 3D and 2D view">
        <span id="label-mode-2d">2D view</span>
      </button>
    </div>
  `;
  let is2DMode = false;
  document.getElementById('btn-campus-fast')?.addEventListener('click', () => actions.onCampusView?.());
  document.getElementById('btn-kakinada-fast')?.addEventListener('click', () => actions.onKakinadaView?.());
  const btn2D = document.getElementById('btn-toggle-2d');
  btn2D?.addEventListener('click', () => {
    is2DMode = !is2DMode;
    btn2D.classList.toggle('active', is2DMode);
    const label = document.getElementById('label-mode-2d');
    if (label) label.textContent = is2DMode ? '3D view' : '2D view';
    actions.onToggle2D?.(is2DMode);
  });
}
