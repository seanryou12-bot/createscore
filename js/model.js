// 악보 데이터와 음악 이론 계산 (화면과 무관)
(function (root) {
  'use strict';

  // 길이 단위(tick): 온음표 = 64
  const DUR_TICKS = { w: 64, h: 32, q: 16, '8': 8, '16': 4, '32': 2 };
  const STAFFS = ['rh', 'lh'];
  const STEPS = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
  const SEMITONES = [0, 2, 4, 5, 7, 9, 11];
  // 조표: 양수 = 샵 개수, 음수 = 플랫 개수
  const KEYS = { Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7 };
  const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
  const TIME_SIGS = ['4/4', '3/4', '2/4', '2/2', '6/8', '3/8', '9/8', '12/8'];
  const DYNAMICS = { pp: 0.22, p: 0.34, mp: 0.47, mf: 0.62, f: 0.8, ff: 1.0 };
  const ARTS = ['accent', 'staccato', 'tenuto', 'marcato', 'fermata'];
  // 음높이 p = 옥타브*7 + 계이름(C=0)
  const RANGE = { rh: [14, 56], lh: [0, 45] };

  const eventTicks = (e) => DUR_TICKS[e.dur] * (e.dot ? 1.5 : 1);
  const usedTicks = (events) => events.reduce((s, e) => s + eventTicks(e), 0);
  function capacity(timeSig) {
    const [n, d] = timeSig.split('/').map(Number);
    return (n * 64) / d;
  }
  // shift: 원래보다 몇 반음 옮겼는지, key: 곡의 조표와 다를 때만 지정. prev의 조를 이어받는다
  const emptyMeasure = (prev) => ({ rh: [], lh: [], chords: [], shift: prev?.shift || 0, key: prev?.key || null });
  const keyOf = (score, mi) => score.measures[mi]?.key || score.key;

  // 코드 종류 -> 근음에서의 반음 간격
  const QUALITIES = {
    '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], '-': [0, 3, 7], 5: [0, 7],
    7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11], '△7': [0, 4, 7, 11],
    m7: [0, 3, 7, 10], min7: [0, 3, 7, 10], '-7': [0, 3, 7, 10], mM7: [0, 3, 7, 11], mmaj7: [0, 3, 7, 11],
    dim: [0, 3, 6], '°': [0, 3, 6], dim7: [0, 3, 6, 9], '°7': [0, 3, 6, 9], m7b5: [0, 3, 6, 10], 'ø': [0, 3, 6, 10],
    aug: [0, 4, 8], '+': [0, 4, 8], aug7: [0, 4, 8, 10], '7#5': [0, 4, 8, 10], '7b5': [0, 4, 6, 10],
    sus: [0, 5, 7], sus4: [0, 5, 7], sus2: [0, 2, 7], '7sus4': [0, 5, 7, 10],
    6: [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
    9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], M9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
    '7b9': [0, 4, 7, 10, 13], '7#9': [0, 4, 7, 10, 15], 11: [0, 7, 10, 14, 17], m11: [0, 3, 7, 10, 14, 17], 13: [0, 4, 7, 10, 14, 21],
  };
  const ACCIDENTAL = { '': 0, '#': 1, b: -1 };

  // 근음에서의 반음 간격 -> 계이름 간격
  const DEGREES = { 0: 0, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 4, 9: 5, 10: 6, 11: 6, 13: 8, 14: 8, 15: 8, 17: 10, 21: 12 };
  const spelled = (p, midi) => ({ p, alter: midi - (12 * (Math.floor(p / 7) + 1) + SEMITONES[p % 7]) });

  /** 'Gm7', 'F#', 'C/E' 등을 해석한다. 알 수 없으면 null. midis는 근음을 3옥타브에 둔 기본 자리. */
  function parseChord(text) {
    const s = String(text ?? '').trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '');
    const found = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(s);
    if (!found) return null;
    const [, root, acc, quality, bass, bassAcc] = found;
    if (!Object.prototype.hasOwnProperty.call(QUALITIES, quality)) return null;
    const pc = (letter, sign) => SEMITONES[STEPS.indexOf(letter.toLowerCase())] + ACCIDENTAL[sign];
    const base = 48 + pc(root, acc);
    const midis = QUALITIES[quality].map((n) => base + n);
    let name = root.toUpperCase() + acc + quality;
    const rootP = 3 * 7 + STEPS.indexOf(root.toLowerCase());
    const notes = QUALITIES[quality].map((n, i) => {
      // 감7화음의 7음은 겹내림 7음으로 적는다
      const degree = n === 9 && (quality === 'dim7' || quality === '°7') ? 6 : DEGREES[n];
      return spelled(rootP + degree, midis[i]);
    });
    if (bass) {
      let low = 36 + ((pc(bass, bassAcc) + 12) % 12);
      while (low + 12 < base) low += 12;
      midis.unshift(low);
      const step = STEPS.indexOf(bass.toLowerCase());
      const octave = Math.round((low - SEMITONES[step] - ACCIDENTAL[bassAcc]) / 12) - 1;
      notes.unshift(spelled(octave * 7 + step, low));
      name += '/' + bass.toUpperCase() + bassAcc;
    }
    return { name, midis, notes };
  }

  /** 마디별로 울리는 코드 구간. 코드는 다음 코드가 나올 때까지 이어진다. */
  function chordSegments(score) {
    const cap = capacity(score.timeSig);
    let current = null;
    return score.measures.map((measure) => {
      const list = measure.chords || [];
      const starts = list.map((x, k) => ({ t: x.t, name: x.name, k }));
      if (current && !(list[0]?.t === 0)) starts.unshift({ t: 0, name: current, k: -1 });
      if (list.length) current = list[list.length - 1].name;
      return starts.map((x, n) => ({ ...x, end: starts[n + 1]?.t ?? cap }));
    });
  }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function newScore() {
    return {
      id: newId(),
      instrument: 'piano',
      title: '제목 없는 곡', composer: '', tempo: 100, timeSig: '4/4', key: 'C',
      measures: Array.from({ length: 8 }, () => emptyMeasure()),
    };
  }

  function keyAlter(key, step) {
    const n = KEYS[key] || 0;
    if (n > 0 && SHARP_ORDER.slice(0, n).includes(step)) return 1;
    if (n < 0 && SHARP_ORDER.slice(7 + n).includes(step)) return -1;
    return 0;
  }

  /**
   * 각 음표의 실제 반음 변화를 계산한다. 임시표는 같은 마디 안에서 유지되고,
   * 붙임줄로 이어진 음은 마디를 넘어도 앞 음을 따른다.
   * 반환: Map(event -> [{p, acc, alter, tiedFrom}])
   */
  function resolvePitches(score) {
    const out = new Map();
    for (const staff of STAFFS) {
      let prev = null;
      for (const measure of score.measures) {
        const key = measure.key || score.key;
        const carried = {};
        for (const ev of measure[staff]) {
          if (ev.rest) { prev = null; continue; }
          const list = ev.pitches.map(({ p, acc }) => {
            const tied = prev && prev.ev.tie ? prev.list.find((x) => x.p === p) : null;
            let alter;
            if (acc !== null && acc !== undefined) alter = acc;
            else if (tied) alter = tied.alter;
            else if (p in carried) alter = carried[p];
            else alter = keyAlter(key, p % 7);
            carried[p] = alter;
            return { p, acc: acc ?? null, alter, tiedFrom: !!tied && tied.alter === alter };
          });
          out.set(ev, list);
          prev = { ev, list };
        }
      }
    }
    return out;
  }

  const midiOf = (p, alter) => 12 * (Math.floor(p / 7) + 1) + SEMITONES[p % 7] + alter;

  /** 재생 일정 생성. startMeasure부터 endMeasure까지(생략하면 곡 끝). 시간 단위는 초. */
  function buildPlayback(score, startMeasure = 0, endMeasure = null) {
    const cap = capacity(score.timeSig);
    const secPerTick = 60 / score.tempo / 16;
    const pitches = resolvePitches(score);

    let last = -1;
    score.measures.forEach((m, i) => { if (m.rh.length || m.lh.length || m.chords?.length) last = i; });
    if (endMeasure !== null) last = endMeasure;
    const segments = chordSegments(score);

    // 모든 음표의 절대 위치(tick)
    const items = [];
    const dyns = [];
    for (let mi = 0; mi <= last; mi++) {
      for (const staff of STAFFS) {
        let t = mi * cap;
        score.measures[mi][staff].forEach((ev, i) => {
          const len = eventTicks(ev);
          items.push({ ev, staff, mi, i, start: t, end: t + len });
          if (ev.dyn) dyns.push({ t, level: DYNAMICS[ev.dyn] });
          t += len;
        });
      }
    }
    dyns.sort((a, b) => a.t - b.t);
    const levelAt = (t) => dyns.reduce((level, d) => (d.t <= t ? d.level : level), DYNAMICS.mf);

    // 왼손을 적지 않은 마디는 코드를 왼손으로 친다
    const chords = [];
    for (let mi = 0; mi <= last; mi++) {
      for (const seg of segments[mi]) {
        chords.push({
          ...seg, mi, start: mi * cap + seg.t, end: mi * cap + seg.end,
          sound: !score.measures[mi].lh.length,
        });
      }
    }

    // 늘임표: 해당 구간의 시간을 양손 모두 늘린다
    const total = (last + 1) * cap;
    const marks = [...new Set([0, total, ...[...items, ...chords].flatMap((x) => [x.start, x.end])])].sort((a, b) => a - b);
    const timeAt = new Map([[0, 0]]);
    let acc = 0;
    for (let k = 1; k < marks.length; k++) {
      const a = marks[k - 1], b = marks[k];
      const held = items.some((x) => x.ev.art.fermata && x.start <= a && x.end >= b);
      acc += (b - a) * secPerTick * (held ? 1.8 : 1);
      timeAt.set(b, acc);
    }

    const offset = startMeasure * cap;
    const t0 = timeAt.get(offset) ?? acc;
    const notes = [];
    const marksOut = [];
    for (const staff of STAFFS) {
      const open = new Map(); // 붙임줄로 이어지는 중인 음 (midi -> note)
      for (const x of items.filter((it) => it.staff === staff)) {
        if (x.start < offset) continue;
        const start = timeAt.get(x.start) - t0;
        const end = timeAt.get(x.end) - t0;
        marksOut.push({ id: `${x.mi}:${staff}:${x.i}`, start, end });
        if (x.ev.rest) { open.clear(); continue; }

        const art = x.ev.art;
        let vel = levelAt(x.start);
        if (art.accent) vel *= 1.45;
        if (art.marcato) vel *= 1.65;
        let gate = 0.95;
        if (art.tenuto) gate = 1.0;
        if (art.marcato) gate = 0.75;
        if (art.staccato) gate = art.tenuto ? 0.7 : 0.4;

        const next = new Map();
        for (const { p, alter } of pitches.get(x.ev)) {
          const midi = midiOf(p, alter);
          let note = open.get(midi);
          if (note) note.dur = start - note.start + (end - start) * gate;
          else {
            note = { midi, start, dur: (end - start) * gate, vel };
            notes.push(note);
          }
          if (x.ev.tie) {
            note.dur = end - note.start;
            next.set(midi, note);
          }
        }
        open.clear();
        next.forEach((v, k) => open.set(k, v));
      }
    }
    for (const x of chords) {
      if (x.start < offset) continue;
      const start = timeAt.get(x.start) - t0;
      const end = timeAt.get(x.end) - t0;
      if (x.k >= 0) marksOut.push({ id: `chord:${x.mi}:${x.k}`, start, end });
      if (!x.sound) continue;
      for (const midi of parseChord(x.name).midis) {
        notes.push({ midi, start, dur: (end - start) * 0.95, vel: levelAt(x.start) * 0.7 });
      }
    }
    notes.sort((a, b) => a.start - b.start);
    return { notes, marks: marksOut, length: Math.max(0, acc - t0) };
  }

  // ───── 조옮김 ─────
  const mod = (n, d) => ((n % d) + d) % d;
  const tonicStep = (key) => STEPS.indexOf(key[0].toLowerCase());
  const tonicPc = (key) => mod(KEYS[key] * 7, 12);

  /** key를 n반음 옮긴 조. 조표가 가장 적은 이름을 고른다 */
  function transposeKey(key, n) {
    if (mod(n, 12) === 0) return key;
    const pc = mod(tonicPc(key) + n, 12);
    return Object.keys(KEYS)
      .filter((k) => tonicPc(k) === pc)
      .sort((a, b) => Math.abs(KEYS[a]) - Math.abs(KEYS[b]) || (KEYS[b] - KEYS[a]) * Math.sign(n))[0];
  }

  /** n반음 옮길 때 계이름이 몇 칸 움직이는지 */
  function stepsFor(key, newKey, n) {
    const d = mod(tonicStep(newKey) - tonicStep(key), 7);
    return d + 7 * Math.round(((n * 7) / 12 - d) / 7);
  }

  /** 겹올림·겹내림은 이웃 계이름으로 바꿔 적는다 */
  function move(p, alter, steps, n) {
    const midi = midiOf(p, alter) + n;
    let q = p + steps;
    while (midi - midiOf(q, 0) > 1) q++;
    while (midi - midiOf(q, 0) < -1) q--;
    return { p: q, alter: midi - midiOf(q, 0) };
  }

  function transposeChordName(name, steps, n) {
    const part = (text) => {
      const [, letter, sign, rest] = /^([A-G])([#b]?)(.*)$/.exec(text);
      let { p, alter } = move(28 + STEPS.indexOf(letter.toLowerCase()), ACCIDENTAL[sign], steps, n);
      // E#, B#, Cb, Fb는 읽기 쉬운 제자리음으로
      if (alter === 1 && [2, 6].includes(mod(p, 7))) { p++; alter = 0; }
      if (alter === -1 && [0, 3].includes(mod(p, 7))) { p--; alter = 0; }
      return STEPS[mod(p, 7)].toUpperCase() + (alter === 1 ? '#' : alter === -1 ? 'b' : '') + rest;
    };
    return name.split('/').map(part).join('/');
  }

  /**
   * list의 마디들을 옮긴 새 악보를 돌려준다. amount(mi)는 그 마디를 옮길 반음 수.
   * 음역을 벗어나면 예외를 던진다.
   */
  function transpose(score, list, amount) {
    const out = JSON.parse(JSON.stringify(score));
    const picked = new Set(list.filter((mi) => amount(mi) !== 0));
    if (!picked.size) return out;
    const segments = chordSegments(score);
    const pitches = resolvePitches(score);
    const moved = (mi) => (picked.has(mi) ? amount(mi) : 0);

    for (let mi = 0; mi < out.measures.length; mi++) {
      // 옮기는 양이 달라지는 경계: 이어지던 코드는 적어 두고, 붙임줄은 끊는다
      if (mi > 0 && moved(mi) !== moved(mi - 1)) {
        const first = segments[mi][0];
        if (first && first.k === -1) out.measures[mi].chords.unshift({ t: 0, name: first.name });
        for (const staff of STAFFS) {
          const tail = out.measures[mi - 1][staff].at(-1);
          if (tail) tail.tie = false;
        }
      }
    }

    const everything = picked.size === out.measures.length;
    for (const mi of picked) {
      const n = amount(mi);
      const measure = out.measures[mi];
      const key = keyOf(score, mi);
      const newKey = transposeKey(key, n);
      const steps = stepsFor(key, newKey, n);
      for (const staff of STAFFS) {
        const carried = {};
        measure[staff].forEach((ev, i) => {
          if (ev.rest) return;
          const [lo, hi] = RANGE[staff];
          const before = i > 0 ? measure[staff][i - 1] : out.measures[mi - 1]?.[staff].at(-1);
          ev.pitches = pitches.get(score.measures[mi][staff][i]).map((note) => {
            const to = move(note.p, note.alter, steps, n);
            if (to.p < lo || to.p > hi) throw new Error(`${mi + 1}마디의 음이 음역을 벗어납니다.`);
            const tied = before?.tie && before.pitches.some((x) => x.p === to.p);
            const expected = tied ? to.alter : carried[to.p] ?? keyAlter(newKey, mod(to.p, 7));
            carried[to.p] = to.alter;
            return { p: to.p, acc: note.acc === null && to.alter === expected ? null : to.alter };
          });
        });
      }
      measure.chords = measure.chords.map((x) => ({ t: x.t, name: transposeChordName(x.name, steps, n) }));
      measure.shift += n;
      measure.key = newKey;
    }
    if (everything) out.key = out.measures[0].key;
    for (const measure of out.measures) if (measure.key === out.key) measure.key = null;
    return out;
  }

  /** 떨어져 있는 마디들을 순서대로 이어서 재생하는 일정 */
  function buildSelection(score, list) {
    const sorted = [...list].sort((a, b) => a - b);
    const plan = { notes: [], marks: [], length: 0 };
    for (let i = 0; i < sorted.length; i++) {
      const from = sorted[i];
      while (sorted[i + 1] === sorted[i] + 1) i++;
      const part = buildPlayback(score, from, sorted[i]);
      for (const x of part.notes) plan.notes.push({ ...x, start: x.start + plan.length });
      for (const x of part.marks) plan.marks.push({ ...x, start: x.start + plan.length, end: x.end + plan.length });
      plan.length += part.length;
    }
    return plan;
  }

  // ───── 마디 복사 / 붙여넣기 ─────
  /** list의 마디들을 복사한다. 앞에서 이어받던 코드·임시표는 함께 적어서 똑같이 들리게 한다 */
  function copyMeasures(score, list) {
    const sorted = [...list].sort((a, b) => a - b);
    const segments = chordSegments(score);
    const pitches = resolvePitches(score);
    const measures = sorted.map((mi) => {
      const out = JSON.parse(JSON.stringify(score.measures[mi]));
      out.key = keyOf(score, mi);
      if (sorted.includes(mi - 1)) return out;
      const first = segments[mi][0];
      if (first && first.k === -1) out.chords.unshift({ t: 0, name: first.name });
      for (const staff of STAFFS) {
        const ev = score.measures[mi][staff][0];
        pitches.get(ev)?.forEach((note, k) => { if (note.tiedFrom) out[staff][0].pitches[k].acc = note.alter; });
      }
      return out;
    });
    // 복사한 범위 밖으로 나가는 붙임줄은 끊는다
    for (const staff of STAFFS) {
      const tail = measures.at(-1)[staff].at(-1);
      if (tail) tail.tie = false;
    }
    return { timeSig: score.timeSig, measures };
  }

  /**
   * at번째 마디부터 clip의 마디들로 덮어쓴 새 악보를 돌려준다. 모자란 마디는 새로 만든다.
   * 박자가 맞지 않으면 예외를 던진다.
   */
  function pasteMeasures(score, at, clip) {
    const cap = capacity(score.timeSig);
    const tooLong = (m) => STAFFS.some((s) => usedTicks(m[s]) > cap) || m.chords.some((x) => x.t >= cap);
    if (clip.measures.some(tooLong)) throw new Error(`복사한 마디(${clip.timeSig})가 ${score.timeSig} 박자에 들어가지 않습니다.`);

    const out = JSON.parse(JSON.stringify(score));
    const pasted = sanitize({ timeSig: score.timeSig, measures: clip.measures }).measures;
    pasted.forEach((measure, i) => {
      if (measure.key === out.key) measure.key = null;
      while (out.measures.length < at + i) out.measures.push(emptyMeasure(out.measures.at(-1)));
      out.measures[at + i] = measure;
    });

    // 뒤 마디가 이어받던 코드는 바뀌지 않게 적어 둔다
    const next = at + pasted.length;
    const before = chordSegments(score)[next]?.[0];
    if (before && before.k === -1 && chordSegments(out)[next][0].name !== before.name) {
      out.measures[next].chords.unshift({ t: 0, name: before.name });
    }
    return out;
  }

  /** 저장 파일을 검사해서 안전한 악보 객체로 만든다. 형식이 틀리면 예외. */
  function sanitize(data) {
    if (!data || !Array.isArray(data.measures)) throw new Error('악보 파일 형식이 아닙니다.');
    const score = newScore();
    if (typeof data.id === 'string' && data.id) score.id = data.id;
    if (typeof data.instrument === 'string' && /^[a-z]{1,20}$/.test(data.instrument)) score.instrument = data.instrument;
    score.title = String(data.title ?? '');
    score.composer = String(data.composer ?? '');
    score.tempo = Math.min(300, Math.max(20, Number(data.tempo) || 100));
    if (TIME_SIGS.includes(data.timeSig)) score.timeSig = data.timeSig;
    if (Object.prototype.hasOwnProperty.call(KEYS, data.key)) score.key = data.key;
    const cap = capacity(score.timeSig);
    score.measures = data.measures.map((m) => {
      const out = emptyMeasure();
      if (Number.isInteger(m?.shift) && Math.abs(m.shift) <= 48) out.shift = m.shift;
      if (Object.prototype.hasOwnProperty.call(KEYS, m?.key)) out.key = m.key;
      for (const staff of STAFFS) {
        let used = 0;
        for (const e of Array.isArray(m?.[staff]) ? m[staff] : []) {
          if (!Object.prototype.hasOwnProperty.call(DUR_TICKS, e?.dur)) continue;
          const [lo, hi] = RANGE[staff];
          const list = (Array.isArray(e.pitches) ? e.pitches : [])
            .filter((n) => Number.isInteger(n?.p) && n.p >= lo && n.p <= hi)
            .map((n) => ({ p: n.p, acc: [-1, 0, 1].includes(n.acc) ? n.acc : null }))
            .sort((a, b) => a.p - b.p);
          const ev = {
            dur: e.dur, dot: !!e.dot, rest: !!e.rest || !list.length, pitches: [],
            art: Object.fromEntries(ARTS.map((a) => [a, !!e.art?.[a]])),
            dyn: Object.prototype.hasOwnProperty.call(DYNAMICS, e.dyn) ? e.dyn : '',
            tie: !!e.tie,
          };
          if (!ev.rest) ev.pitches = list;
          if (used + eventTicks(ev) > cap) break;
          used += eventTicks(ev);
          out[staff].push(ev);
        }
      }
      for (const x of Array.isArray(m?.chords) ? m.chords : []) {
        const chord = parseChord(x?.name);
        if (chord && Number.isInteger(x.t) && x.t >= 0 && x.t < cap && !out.chords.some((y) => y.t === x.t)) {
          out.chords.push({ t: x.t, name: chord.name });
        }
      }
      out.chords.sort((a, b) => a.t - b.t);
      return out;
    });
    if (!score.measures.length) score.measures = [emptyMeasure()];
    return score;
  }

  const api = {
    DUR_TICKS, STAFFS, STEPS, KEYS, TIME_SIGS, DYNAMICS, ARTS, RANGE,
    eventTicks, usedTicks, capacity, emptyMeasure, newScore, keyAlter,
    keyOf, transposeKey, transpose, buildSelection, copyMeasures, pasteMeasures, resolvePitches, midiOf, parseChord, chordSegments, buildPlayback, sanitize,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Model = api;
})(this);
