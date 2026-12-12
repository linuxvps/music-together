/* The settings sheet, for every member: this phone's EQ (where Web Audio is used, so not on iOS) and the room's sleep timer. */
import { $, show, store, openSheetById, paintRange } from './ui.js';

const EQ_LABELS = ['60', '230', '910', '3.6k', '14k'];
const PRESETS = { flat: [0, 0, 0, 0, 0], bass: [7, 4, 0, 0, 1], vocal: [-2, 0, 4, 3, 0], treble: [0, 0, 0, 4, 7] };
const PRESET_NAMES = { flat: 'Flat', bass: 'Bass boost', vocal: 'Vocals', treble: 'Bright' };
const SLEEP = [['', 'Off'], ['15', '15 min'], ['30', '30 min'], ['60', '1 hour'], ['end', 'End of this song']];

export function setupSettings(player) {
  $('settingsBtn').onclick = (e) => openSheetById('settingsSheet', e.currentTarget);

  const { eq } = player;
  show('eqSetting', eq.length > 0);
  let eqState = store.get('baham.eq', { preset: 'flat', gains: PRESETS.flat });
  const presetBtns = Object.entries(PRESET_NAMES).map(([k, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => { eqState = { preset: k, gains: [...PRESETS[k]] }; applyEq(); };
    b.dataset.k = k;
    $('eqPresets').append(b);
    return b;
  });
  const eqInputs = EQ_LABELS.map((label) => {
    const lab = document.createElement('span');
    lab.textContent = `${label} Hz`;
    const r = document.createElement('input');
    Object.assign(r, { type: 'range', min: -12, max: 12, step: 1 });
    r.setAttribute('aria-label', `${label} Hz`);
    const val = document.createElement('span');
    val.className = 'num ltr';
    r.oninput = () => { eqState = { preset: 'custom', gains: eqInputs.map((x) => Number(x.value)) }; applyEq(); };
    $('eqBands').append(lab, r, val);
    r.valEl = val;
    return r;
  });
  function applyEq() {
    eqState.gains.forEach((g, i) => {
      if (eq[i]) eq[i].gain.value = g;
      eqInputs[i].value = g;
      paintRange(eqInputs[i]);
      eqInputs[i].valEl.textContent = `${g > 0 ? '+' : ''}${g} dB`;
      eqInputs[i].setAttribute('aria-valuetext', `${g} decibels`);
    });
    presetBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === eqState.preset));
    store.set('baham.eq', eqState);
  }
  applyEq();

  // The sleep timer runs on the server (it pauses the room for everyone); every device shows its state.
  const sleepBtns = SLEEP.map(([v, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.v = v;
    b.onclick = () => player.control({ a: 'sleep', v });
    $('sleepSeg').append(b);
    return b;
  });
  const showSleep = (s) => sleepBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === (s?.v ?? '')));
  showSleep(null);
  player.onSync = (st) => showSleep(st.queue.sleep);
}
