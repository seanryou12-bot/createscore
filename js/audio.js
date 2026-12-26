// Web Audio로 피아노 비슷한 소리를 합성해 재생한다 (외부 음원 없음)
(function (root) {
  'use strict';
  let ctx = null;
  let frame = 0;

  function playNote(out, wave, { midi, start, dur, vel }, t0) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const at = t0 + start;
    const off = at + Math.max(0.05, dur);
    const peak = 0.22 * vel;
    const decay = Math.max(0.5, 3.2 - (midi - 36) / 24); // 낮은 음일수록 길게 울림

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.value = freq;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(12000, freq * (4 + 8 * vel)), at);
    filter.frequency.setTargetAtTime(Math.min(12000, freq * 2), at, 0.4);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + 0.008);
    gain.gain.setTargetAtTime(0, at + 0.008, decay / 3);
    gain.gain.setTargetAtTime(0, off, 0.04);

    osc.connect(filter).connect(gain).connect(out);
    osc.start(at);
    osc.stop(off + 0.4);
  }

  function stop() {
    cancelAnimationFrame(frame);
    if (ctx) { ctx.close(); ctx = null; }
  }

  function start(plan, { onFrame, onEnd }) {
    stop();
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    const harmonics = [0, 1, 0.45, 0.24, 0.12, 0.08, 0.04, 0.02];
    const wave = ctx.createPeriodicWave(new Float32Array(harmonics), new Float32Array(harmonics.length));
    const t0 = ctx.currentTime + 0.1;
    plan.notes.forEach((n) => playNote(comp, wave, n, t0));

    const tick = () => {
      if (!ctx) return;
      const now = ctx.currentTime - t0;
      onFrame(plan.marks.filter((m) => now >= m.start && now < m.end).map((m) => m.id));
      if (now > plan.length + 0.5) { stop(); onEnd(); return; }
      frame = requestAnimationFrame(tick);
    };
    tick();
  }

  /** 음표를 입력할 때 짧게 들려주기 */
  function preview(midis) {
    if (ctx) return;
    const temp = new (window.AudioContext || window.webkitAudioContext)();
    ctx = temp;
    const wave = ctx.createPeriodicWave(new Float32Array([0, 1, 0.45, 0.24, 0.12]), new Float32Array(5));
    midis.forEach((midi) => playNote(ctx.destination, wave, { midi, start: 0, dur: 0.35, vel: 0.7 }, ctx.currentTime));
    ctx = null;
    setTimeout(() => temp.close(), 900);
  }

  root.Player = { start, stop, preview, get playing() { return !!ctx; } };
})(this);
