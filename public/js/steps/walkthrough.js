import { esc } from '../format.js';
import { TEXTS } from '../state.js';
import { btn, errBanner, photoGrid, warnNote } from '../ui.js';

export function render(state) {
  const vision = state.session.vision;
  const photos = state.uploads.walk.length
    ? []
    : [
        { caption: 'Shelf run, front' },
        { caption: 'Shelf run, rear' },
        { caption: 'Counter, visi cooler, freezer' },
        { caption: 'Stock room' },
      ];

  return `
  ${errBanner(state)}
  <div class="card">
    <div class="card-head">
      <div>
        <div class="eyebrow">Step 2 of 6 · Walkthrough</div>
        <h1>Walk the shop once.</h1>
        <p class="lede">Four photos are enough for a kirana. The model turns them into lines: what it is, how many, what it costs to replace. It never sees a premium and never sees a rupee of settlement.</p>
        <div class="badge-row">
          <span class="badge ai">${vision.live ? 'Vision reads pixels' : 'Seeded demo lines'}</span>
          <span class="badge code">Code writes the register</span>
          <span class="badge human">Owner corrects any line</span>
        </div>
      </div>
    </div>
    ${photoGrid(state, photos, 'walk')}
    <div class="row between" style="margin-top:16px">
      <div class="row">
        <label class="btn ghost small" style="cursor:pointer">
          Add your own photos
          <input type="file" id="walk-files" accept="image/*" multiple hidden />
        </label>
        ${btn(state, TEXTS[state.lang].walk, 'walkthrough', 'btn teal', 'walkthrough')}
      </div>
      <span class="small muted">${vision.live ? `Live vision: ${esc(vision.model)}` : 'Mock provider: seeded shop, no pixels read'}</span>
    </div>
    ${warnNote('<b>Photograph shelves, stock and equipment, not people.</b> This build has no face detector and no blur step. On a live provider it refuses to send any photo until an operator confirms there are no people in them. On the mock provider no photo leaves this machine at all.')}
    ${!vision.live ? warnNote('<b>This run is on the mock provider.</b> The four tiles above are stand-ins; the extractor returns the seeded demo shop so the demo works with no API key. Set <span class="mono">VISION_PROVIDER</span> and <span class="mono">VISION_API_KEY</span> to read real photos.') : ''}
  </div>`;
}
