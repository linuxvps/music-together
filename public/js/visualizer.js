/** Frequency bars drawn from an AnalyserNode; pauses while the tab is hidden. */
export function startVisualizer(canvas, analyser) {
  const g = canvas.getContext('2d');
  const data = new Uint8Array(analyser.frequencyBinCount);
  const bars = 48;

  function frame() {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
    const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
    analyser.getByteFrequencyData(data);
    const grad = g.createLinearGradient(0, h, w, 0);
    grad.addColorStop(0, '#e0568b');
    grad.addColorStop(1, '#9b5de5');
    g.fillStyle = grad;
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
