// Web Audio로 여러 악기 소리를 합성해 재생한다 (외부 음원 없음)
(function (root) {
  'use strict';
  let ctx = null;
  let frame = 0;
  const pluckCache = new Map(); // 뜯는 악기의 파형은 만드는 데 시간이 걸려 보관한다

  const INSTRUMENTS = [
    { id: 'piano', name: '피아노' },
    { id: 'upright', name: '업라이트 피아노' },
    { id: 'rockpiano', name: '락 피아노' },
    { id: 'epiano', name: '전자 피아노' },
    { id: 'acoustic', name: '통기타' },
    { id: 'electric', name: '일렉 기타' },
    { id: 'comp', name: '컴프 기타' },
    { id: 'blues', name: '블루스 기타' },
    { id: 'metal', name: '메탈 기타' },
    { id: 'harp', name: '하프' },
    { id: 'flute', name: '플루트' },
    { id: 'violin', name: '바이올린' },
    { id: 'organ', name: '오르간' },
  ];

  const freqOf = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  // ───── 음 하나를 만드는 방식 ─────

  /** 소리 크기 곡선: 치고 나서 줄어들며, 음 길이가 끝나면 멈춘다 */
  function envelope(c, at, off, { peak, attack, decay, sustain = 0, release }) {
    const gain = c.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + attack);
    gain.gain.setTargetAtTime(peak * sustain, at + attack, decay);
    gain.gain.setTargetAtTime(0, Math.max(off, at + attack), release);
    return gain;
  }

  function oscillator(c, wave, freq, at, end, detune = 0) {
    const osc = c.createOscillator();
    if (typeof wave === 'string') osc.type = wave;
    else osc.setPeriodicWave(c.createPeriodicWave(new Float32Array(wave.length), new Float32Array(wave)));
    osc.frequency.value = freq;
    osc.detune.value = detune;
    osc.start(at);
    osc.stop(end);
    return osc;
  }

  function lowpass(c, at, from, to, time) {
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(16000, from), at);
    filter.frequency.setTargetAtTime(Math.min(16000, to), at, time);
    return filter;
  }

  /** 망치로 치는 현: 배음 파형 + 점점 어두워지는 필터 */
  const struck = ({ wave, bright, ring, detunes = [0], level }) => (c, out, { midi, vel }, at, off) => {
    const freq = freqOf(midi);
    const decay = Math.max(0.5, ring - (midi - 36) / 24) / 3; // 낮은 음일수록 길게 울림
    const filter = lowpass(c, at, freq * (bright + bright * 2 * vel), freq * 2, 0.4);
    const gain = envelope(c, at, off, { peak: (level * vel) / detunes.length, attack: 0.006, decay, release: 0.04 });
    for (const detune of detunes) oscillator(c, wave, freq, at, off + 0.4, detune).connect(filter);
    filter.connect(gain).connect(out);
  };

  /** 전자 피아노: 한 파형이 다른 파형의 음높이를 흔드는 FM 방식 */
  const electricPiano = (c, out, { midi, vel }, at, off) => {
    const freq = freqOf(midi);
    const carrier = oscillator(c, 'sine', freq, at, off + 0.5);
    const modulator = oscillator(c, 'sine', freq, at, off + 0.5);
    const depth = c.createGain();
    depth.gain.setValueAtTime(freq * 2.2 * vel, at);
    depth.gain.setTargetAtTime(freq * 0.3, at, 0.25);
    modulator.connect(depth).connect(carrier.frequency);
    carrier.connect(envelope(c, at, off, { peak: 0.24 * vel, attack: 0.004, decay: 0.8, release: 0.08 })).connect(out);
  };

  /** 줄을 뜯는 소리 (Karplus-Strong). soft: 손끝의 부드러움, damp: 고음이 사라지는 정도 */
  function pluckBuffer(c, midi, { soft, damp, ring }) {
    const key = [c.sampleRate, midi, soft, damp, ring].join();
    if (pluckCache.has(key)) return pluckCache.get(key);
    const rate = c.sampleRate;
    const freq = freqOf(midi);
    const period = Math.max(2, Math.floor(rate / freq - damp));
    const seconds = Math.max(1, ring - (midi - 48) / 20);
    const data = new Float32Array(Math.ceil(rate * seconds));
    let seed = midi * 7919 + 1;
    let last = 0;
    for (let i = 0; i <= period; i++) {
      seed = (seed * 16807) % 2147483647;
      last = last * soft + ((seed / 2147483647) * 2 - 1) * (1 - soft);
      data[i] = last;
    }
    let mean = 0;
    for (let i = 0; i <= period; i++) mean += data[i] / (period + 1);
    let peak = 0;
    for (let i = 0; i <= period; i++) { data[i] -= mean; peak = Math.max(peak, Math.abs(data[i])); }
    for (let i = 0; i <= period; i++) data[i] /= peak || 1;
    const loss = Math.pow(0.001, 1 / (freq * seconds));
    for (let i = period + 1; i < data.length; i++) {
      data[i] = loss * ((1 - damp) * data[i - period] + damp * data[i - period - 1]);
    }
    const buffer = c.createBuffer(1, data.length, rate);
    buffer.copyToChannel(data, 0);
    // 정수 주기로 생긴 음높이 오차는 재생 속도로 맞춘다
    const entry = { buffer, speed: (freq * (period + damp)) / rate };
    pluckCache.set(key, entry);
    return entry;
  }

  const plucked = (tone) => Object.assign((c, out, { midi, vel }, at, off) => {
    const { buffer, speed } = pluckBuffer(c, midi, tone);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = speed;
    const gain = c.createGain();
    gain.gain.setValueAtTime(tone.level * vel, at);
    gain.gain.setTargetAtTime(0, off, tone.release);
    source.connect(gain).connect(out);
    source.start(at);
    source.stop(off + tone.release * 8);
  }, { prepare: (c, midi) => pluckBuffer(c, midi, tone) });

  /** 계속 이어지는 소리(관악기·현악기·오르간). 떨림(vibrato)을 줄 수 있다 */
  const sustained = ({ wave, level, attack, release, vibrato = 0, bright, breath = 0 }) => (c, out, { midi, vel }, at, off) => {
    const freq = freqOf(midi);
    const end = off + release * 8;
    const gain = envelope(c, at, off, { peak: level * vel, attack, decay: 0.3, sustain: 0.85, release });
    const osc = oscillator(c, wave, freq, at, end);
    if (vibrato) {
      const lfo = oscillator(c, 'sine', 5.5, at, end);
      const depth = c.createGain();
      depth.gain.setValueAtTime(0, at);
      depth.gain.linearRampToValueAtTime(vibrato, at + 0.45); // 떨림은 조금 뒤에 시작
      lfo.connect(depth).connect(osc.detune);
    }
    if (bright) osc.connect(lowpass(c, at, freq * bright, freq * bright, 1)).connect(gain);
    else osc.connect(gain);
    if (breath) {
      const noise = c.createBufferSource();
      const buffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noise.buffer = buffer;
      noise.loop = true;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = freq * 2;
      band.Q.value = 3;
      const amount = c.createGain();
      amount.gain.value = breath;
      noise.connect(band).connect(amount).connect(gain);
      noise.start(at);
      noise.stop(end);
    }
    gain.connect(out);
  };

  // ───── 악기 전체에 거는 효과 (앰프, 페달) ─────
  function filterNode(c, type, frequency, gain = 0, Q = 0.7) {
    const node = c.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.gain.value = gain;
    node.Q.value = Q;
    return node;
  }

  function drive(c, amount) {
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * amount);
    shaper.curve = curve;
    shaper.oversample = '4x';
    return shaper;
  }

  const volume = (c, value) => {
    const gain = c.createGain();
    gain.gain.value = value;
    return gain;
  };

  function compressor(c, threshold, ratio, release) {
    const node = c.createDynamicsCompressor();
    node.threshold.value = threshold;
    node.ratio.value = ratio;
    node.attack.value = 0.004;
    node.release.value = release;
    return node;
  }

  /** nodes를 차례로 잇고 입력 지점을 돌려준다 */
  function chain(nodes, out) {
    for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
    nodes[nodes.length - 1].connect(out);
    return nodes[0];
  }

  const PIANO = [0, 1, 0.45, 0.24, 0.12, 0.08, 0.04, 0.02];
  const VOICES = {
    piano: { play: struck({ wave: PIANO, bright: 4, ring: 3.2, level: 0.22 }) },
    upright: {
      play: struck({ wave: [0, 1, 0.6, 0.18, 0.2, 0.05, 0.06], bright: 2.5, ring: 2.3, detunes: [-5, 5], level: 0.24 }),
      effects: (c) => [filterNode(c, 'peaking', 500, 4), filterNode(c, 'lowpass', 5000)],
    },
    rockpiano: {
      play: struck({ wave: [0, 1, 0.7, 0.5, 0.35, 0.25, 0.16, 0.1, 0.06], bright: 7, ring: 2.8, detunes: [-3, 3], level: 0.3 }),
      effects: (c) => [drive(c, 1.8), filterNode(c, 'highshelf', 2500, 5), compressor(c, -20, 4, 0.15), volume(c, 0.6)],
    },
    epiano: { play: electricPiano },
    acoustic: {
      play: plucked({ soft: 0.25, damp: 0.5, ring: 3, level: 0.3, release: 0.06 }),
      effects: (c) => [filterNode(c, 'highpass', 90), filterNode(c, 'peaking', 220, 4), filterNode(c, 'highshelf', 3500, 3)],
    },
    electric: {
      play: plucked({ soft: 0.45, damp: 0.2, ring: 3.5, level: 0.3, release: 0.05 }),
      effects: (c) => [drive(c, 1.2), filterNode(c, 'peaking', 1200, 3), filterNode(c, 'lowpass', 4800)],
    },
    comp: {
      play: plucked({ soft: 0.15, damp: 0.25, ring: 3.5, level: 0.5, release: 0.05 }),
      effects: (c) => [compressor(c, -35, 10, 0.25), filterNode(c, 'highshelf', 2800, 5), filterNode(c, 'lowpass', 6500), volume(c, 0.8)],
    },
    blues: {
      play: plucked({ soft: 0.55, damp: 0.3, ring: 4, level: 0.5, release: 0.08 }),
      effects: (c) => [volume(c, 3), drive(c, 1.6), filterNode(c, 'peaking', 700, 5), filterNode(c, 'lowpass', 3200), volume(c, 0.22)],
    },
    metal: {
      play: plucked({ soft: 0.1, damp: 0.25, ring: 4, level: 0.6, release: 0.025 }),
      effects: (c) => [
        filterNode(c, 'highpass', 90), volume(c, 14), drive(c, 3), filterNode(c, 'peaking', 700, -7),
        drive(c, 1.5), filterNode(c, 'lowpass', 4200), filterNode(c, 'lowpass', 5000), volume(c, 0.14),
      ],
    },
    harp: { play: plucked({ soft: 0.75, damp: 0.5, ring: 4.5, level: 0.45, release: 0.25 }) },
    flute: { play: sustained({ wave: [0, 1, 0.18, 0.06, 0.02], level: 0.2, attack: 0.07, release: 0.05, vibrato: 14, breath: 0.12 }) },
    violin: { play: sustained({ wave: 'sawtooth', level: 0.14, attack: 0.09, release: 0.06, vibrato: 18, bright: 6 }) },
    organ: { play: sustained({ wave: [0, 1, 0.8, 0.5, 0.6, 0, 0.35, 0, 0.3], level: 0.1, attack: 0.02, release: 0.025 }) },
  };

  /** 악기의 효과를 out 앞에 만들고, 음표를 넣는 함수를 돌려준다 */
  function createInstrument(c, id, out) {
    const voice = VOICES[id] || VOICES.piano;
    const input = voice.effects ? chain(voice.effects(c), out) : out;
    return (note, t0) => {
      const at = t0 + note.start;
      voice.play(c, input, note, at, at + Math.max(0.05, note.dur));
    };
  }

  function createMaster(c) {
    const master = c.createDynamicsCompressor();
    master.connect(c.destination);
    return master;
  }

  function stop() {
    cancelAnimationFrame(frame);
    if (ctx) { ctx.close(); ctx = null; }
  }

  const newContext = () => new (window.AudioContext || window.webkitAudioContext)();

  function start(plan, instrument, { onFrame, onEnd }) {
    stop();
    ctx = newContext();
    const play = createInstrument(ctx, instrument, createMaster(ctx));
    // 뜯는 악기의 파형은 미리 만들어 두어야 첫 음들이 밀리지 않는다
    const { prepare } = (VOICES[instrument] || VOICES.piano).play;
    if (prepare) plan.notes.forEach((n) => prepare(ctx, n.midi));
    const t0 = ctx.currentTime + 0.1;
    plan.notes.forEach((n) => play(n, t0));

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
  function preview(midis, instrument) {
    if (ctx) return;
    const temp = newContext();
    const play = createInstrument(temp, instrument, createMaster(temp));
    midis.forEach((midi) => play({ midi, start: 0, dur: 0.45, vel: 0.7 }, temp.currentTime + 0.02));
    setTimeout(() => temp.close(), 1200);
  }

  root.Player = { INSTRUMENTS, createInstrument, createMaster, start, stop, preview, get playing() { return !!ctx; } };
})(this);
