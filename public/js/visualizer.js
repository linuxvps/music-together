/** Frequency bars drawn from an AnalyserNode; pauses while the tab is hidden. */
export function startVisualizer(canvas, analyser) {
  const g = canvas.getContext('2d');
  const data = new Uint8Array(analyser.frequencyBinCount);
  const bars = 48;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#FF8A65';

  function frame() {
    requestAnimationFrame(frame);
    if (document.hidden || canvas.clientWidth === 0) return; // hidden tab or #viz display:none
    const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
    const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
    analyser.getByteFrequencyData(data);
    g.fillStyle = accent;
    const step = Math.floor((data.length * 0.7) / bars);
    const bw = w / bars;
    for (let i = 0; i < bars; i++) {
      const v = data[i * step] / 255;
      if (v < 0.04) continue; // no dashed baseline when silent
      const bh = v * h;
      g.beginPath();
      g.roundRect(i * bw + bw * 0.15, h - bh, bw * 0.7, bh, 3 * devicePixelRatio);
      g.fill();
    }
  }
  frame();
}
