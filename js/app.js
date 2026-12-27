// 편집기 UI
(function () {
  'use strict';
  const M = window.Model;
  const $ = (sel) => document.querySelector(sel);
  const STORE = 'createscore.v1';

  const state = {
    score: load(),
    adding: false,                  // 'note' | 'rest' | false: 켜져 있을 때만 클릭으로 입력
    pen: { dur: 'q', dot: false, acc: null, art: blankArt(), dyn: '', tie: false },
    sel: null,                      // {mi, staff, i}
    cursor: null,                   // 글자 커서처럼 {mi, staff, i}: i번째 음표 앞
    picked: new Set(),              // 선택한 마디 번호들
    undo: [],
    redo: [],
    view: null,
  };

  function blankArt() { return Object.fromEntries(M.ARTS.map((a) => [a, false])); }
  function load() {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) return M.sanitize(JSON.parse(raw));
    } catch (e) { console.warn('자동 저장본을 읽지 못했습니다.', e); }
    return M.newScore();
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state.score)); } catch (e) { /* 저장 공간 사용 불가 */ }
  }

  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ───── 변경 관리 ─────
  function remember(snapshot) {
    state.undo.push(snapshot);
    if (state.undo.length > 200) state.undo.shift();
    state.redo.length = 0;
  }
  /** fn이 false를 돌려주면 아무것도 바꾸지 않은 것으로 본다 */
  function change(fn) {
    stopPlay();
    const before = JSON.stringify(state.score);
    if (fn() === false) return false;
    remember(before);
    refresh();
    return true;
  }
  function history(from, to) {
    if (!from.length) return;
    stopPlay();
    to.push(JSON.stringify(state.score));
    state.score = JSON.parse(from.pop());
    state.sel = null;
    refresh();
  }

  function refresh() {
    save();
    if (Date.now() - window.Versions.lastTime() > 2 * 60 * 1000) window.Versions.add(state.score, 'auto');
    draw();
    syncControls();
  }

  // ───── 커서 ─────
  const eventsAt = (mi, staff) => state.score.measures[mi][staff];

  function endCursor(staff = 'rh') {
    for (let mi = state.score.measures.length - 1; mi >= 0; mi--) {
      const n = eventsAt(mi, staff).length;
      if (n) return { mi, staff, i: n };
    }
    return { mi: 0, staff, i: 0 };
  }

  function placeCaret(scroll = false) {
    document.querySelector('.caret')?.remove();
    state.caretX = null;
    const c = state.cursor;
    c.mi = Math.min(c.mi, state.score.measures.length - 1);
    c.i = Math.min(c.i, eventsAt(c.mi, c.staff).length);
    if (state.sel) return; // 음표를 선택한 동안은 숨긴다
    for (const sys of state.view.systems) {
      const m = sys.measures.find((x) => x.mi === c.mi);
      if (!m) continue;
      const xs = m[c.staff];
      let x = m.noteStart - 4;
      if (c.i > 0) x = c.i < xs.length ? (xs[c.i - 1] + xs[c.i]) / 2 : Math.min(m.x1 - 4, xs[c.i - 1] + 15);
      const top = c.staff === 'rh' ? m.trebleTop : m.bassTop;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      for (const [k, v] of Object.entries({ x1: x, x2: x, y1: top - 8, y2: top + 48 })) line.setAttribute(k, v);
      line.setAttribute('class', 'caret');
      state.caretX = x;
      sys.svg.appendChild(line);
      if (scroll) sys.svg.parentElement.scrollIntoView({ block: 'nearest' });
    }
  }

  function setCursor(cursor, scroll) {
    state.sel = null;
    state.cursor = cursor;
    markSelection();
    syncControls();
    placeCaret(scroll);
  }

  function moveCursor(dir) {
    let { mi, staff, i } = state.cursor;
    i += dir;
    if (i < 0) {
      if (mi === 0) return;
      i = eventsAt(--mi, staff).length;
    } else if (i > eventsAt(mi, staff).length) {
      if (mi === state.score.measures.length - 1) return;
      mi++;
      i = 0;
    }
    setCursor({ mi, staff, i }, true);
  }

  const switchStaff = (staff) => setCursor({ ...state.cursor, staff }, true);

  /** dir -1: 커서 앞 음표(Backspace), +1: 커서 뒤 음표(Delete). 마디가 비었으면 건너간다 */
  function deleteAtCursor(dir) {
    let { mi, staff, i } = state.cursor;
    if (dir < 0) {
      while (i === 0 && mi > 0) i = eventsAt(--mi, staff).length;
      if (i === 0) return;
      i--;
    } else {
      while (i === eventsAt(mi, staff).length && mi < state.score.measures.length - 1) { mi++; i = 0; }
      if (i === eventsAt(mi, staff).length) return;
    }
    change(() => {
      eventsAt(mi, staff).splice(i, 1);
      state.cursor = { mi, staff, i };
    });
    placeCaret(true);
  }

  // ───── 마디 선택 ─────
  const pickedList = () => [...state.picked].sort((x, y) => x - y);
  const allMeasures = () => state.score.measures.map((_, mi) => mi);

  function describe(list) {
    const parts = [];
    for (let i = 0; i < list.length; i++) {
      const from = list[i];
      while (list[i + 1] === list[i] + 1) i++;
      parts.push(list[i] === from ? `${from + 1}` : `${from + 1}~${list[i] + 1}`);
    }
    return parts.join(', ') + '마디';
  }

  function markPicked() {
    document.querySelectorAll('.range').forEach((el) => el.remove());
    for (const mi of state.picked) if (mi >= state.score.measures.length) state.picked.delete(mi);
    for (const sys of state.view.systems) {
      for (const m of sys.measures) {
        if (!state.picked.has(m.mi)) continue;
        sys.svg.prepend(window.ScoreRender.svgEl(sys.svg, 'rect', { class: 'range', x: m.x0, y: m.top, width: m.x1 - m.x0, height: m.bottom - m.top }));
      }
    }
    $('#play-range').disabled = !state.picked.size && !window.Player.playing;
    $('#range-info').textContent = state.picked.size ? `${describe(pickedList())} 선택` : '';
    syncTranspose();
  }

  /**
   * 그냥 클릭: 그 마디만 (이미 그것만 선택돼 있으면 해제)
   * Shift: 하나씩 더하거나 빼기
   * Ctrl: 앞쪽에서 가장 가까운 선택 마디부터 여기까지 모두 더하기
   */
  function selectMeasure(mi, e) {
    if (e.ctrlKey || e.metaKey) {
      const before = pickedList().filter((x) => x < mi).pop();
      for (let k = before ?? mi; k <= mi; k++) state.picked.add(k);
    } else if (e.shiftKey) {
      if (!state.picked.delete(mi)) state.picked.add(mi);
    } else {
      const only = state.picked.size === 1 && state.picked.has(mi);
      state.picked.clear();
      if (!only) state.picked.add(mi);
    }
    markPicked();
  }

  function clearPicked() {
    state.picked.clear();
    markPicked();
  }

  // ───── 마디 복사 / 붙여넣기 ─────
  // 다른 곡이나 다른 탭에도 붙여넣을 수 있게 브라우저에 보관한다
  const CLIP = 'createscore.clipboard';
  let clipboard = null;

  function copyPicked() {
    if (!state.picked.size) { toast('복사할 마디를 먼저 선택하세요. (마디의 빈 곳 클릭)'); return; }
    const list = pickedList();
    clipboard = M.copyMeasures(state.score, list);
    try { localStorage.setItem(CLIP, JSON.stringify(clipboard)); } catch (e) { /* 이 화면에서만 붙여넣기 */ }
    toast(`${describe(list)}를 복사했습니다. 붙여넣을 마디를 선택하고 Ctrl+V`);
  }

  /** 선택한 첫 마디(없으면 커서가 있는 마디)부터 덮어쓴다 */
  function pasteClip() {
    let clip = clipboard;
    try { clip = JSON.parse(localStorage.getItem(CLIP)) || clip; } catch (e) { /* 메모리에 있는 것을 쓴다 */ }
    if (!clip) { toast('복사한 마디가 없습니다.'); return; }
    const at = state.picked.size ? pickedList()[0] : state.cursor.mi;
    const list = clip.measures.map((_, i) => at + i);
    change(() => {
      try {
        state.score = M.pasteMeasures(state.score, at, clip);
      } catch (e) {
        toast(e.message);
        return false;
      }
      state.sel = null;
      state.cursor = { mi: at, staff: state.cursor.staff, i: 0 };
      state.picked = new Set(list);
      toast(`${describe(list)}에 붙여넣었습니다. (되돌리기: Ctrl+Z)`);
    });
  }

  // ───── 조옮김 (선택한 마디, 없으면 전체) ─────
  function syncTranspose() {
    const list = state.picked.size ? pickedList() : allMeasures();
    const same = (get) => (list.every((mi) => get(mi) === get(list[0])) ? get(list[0]) : null);
    const shift = same((mi) => state.score.measures[mi].shift);
    const key = same((mi) => M.keyOf(state.score, mi));
    const amount = shift === null ? '여러 값' : `${shift > 0 ? '+' : ''}${shift}키`;
    $('#transpose-info').textContent = `${state.picked.size ? describe(list) : '전체'}: ${amount} · ${key === null ? '여러 조' : window.ScoreRender.keyName(key)}`;
    $('#transpose-reset').disabled = list.every((mi) => !state.score.measures[mi].shift);
  }

  function transpose(amount) {
    const list = state.picked.size ? pickedList() : allMeasures();
    change(() => {
      try {
        state.score = M.transpose(state.score, list, amount);
      } catch (e) {
        toast(e.message);
        return false;
      }
      state.sel = null;
    });
  }

  // ───── 코드 ─────
  let chordAt = null; // 편집 중인 {mi, t}
  function closeChord() {
    chordAt = null;
    // 숨긴 입력칸에 포커스가 남으면 다음 키 입력이 무시된다
    if ($('#chord-pop').contains(document.activeElement)) document.activeElement.blur();
    $('#chord-pop').hidden = true;
    document.querySelector('.chord.chosen')?.classList.remove('chosen');
  }

  function openChord(e, at, sys) {
    const measure = at.m;
    const cap = M.capacity(state.score.timeSig);
    let label = e.target.closest('.chord');
    let t;
    if (label) t = Number(label.dataset.tick);
    else {
      // 칸 안에 이미 코드가 있으면 그 코드를 고친다
      t = Number(e.target.closest('.lane').dataset.t);
      const inside = state.score.measures[at.mi].chords.find((x) => x.t >= t && x.t < t + cap / 4);
      if (inside) {
        t = inside.t;
        const n = state.score.measures[at.mi].chords.indexOf(inside);
        label = state.view.elements.get(`chord:${at.mi}:${n}`);
      }
    }
    chordAt = { mi: at.mi, t };
    const old = state.score.measures[at.mi].chords.find((x) => x.t === t);
    const pop = $('#chord-pop');
    const sheet = $('#sheet').getBoundingClientRect();
    const box = sys.svg.getBoundingClientRect();
    const k = box.width / sys.width;
    pop.hidden = false;
    const x = box.left - sheet.left + (measure.laneStart + (measure.laneWidth * t) / cap) * k - 20;
    pop.style.left = `${Math.max(4, Math.min(x, sheet.width - pop.offsetWidth - 4))}px`;
    pop.style.top = `${box.top - sheet.top + (measure.laneY + 14) * k}px`;
    $('#chord-where').textContent = `${at.mi + 1}마디 ${Math.floor((t * 4) / cap) + 1}번째 칸`;
    $('#chord-input').defaultValue = old ? old.name : '';
    $('#chord-input').value = $('#chord-input').defaultValue;
    $('#chord-delete').disabled = !old;
    $('#chord-input').focus();
    $('#chord-input').select();
    label?.classList.add('chosen');
  }

  /** name이 비어 있으면 삭제 */
  function setChord(name) {
    if (!chordAt) return;
    const { mi, t } = chordAt;
    const chord = M.parseChord(name);
    if (name.trim() && !chord) {
      toast('알 수 없는 코드입니다. 영문으로 입력하세요. 예: C, Gm7, F#dim, C/E');
      return;
    }
    closeChord();
    const measure = state.score.measures[mi];
    const old = measure.chords.find((x) => x.t === t);
    if ((old?.name ?? '') === (chord?.name ?? '')) return;
    change(() => {
      measure.chords = measure.chords.filter((x) => x.t !== t);
      if (chord) measure.chords.push({ t, name: chord.name });
      measure.chords.sort((x, y) => x.t - y.t);
    });
    if (chord) window.Player.preview(chord.midis, state.score.instrument);
  }

  // ───── 화면 ─────
  function draw() {
    const s = state.score;
    closeChord();
    $('#print-title').textContent = s.title;
    $('#print-composer').textContent = s.composer;
    state.view = window.ScoreRender.render($('#score'), s);
    state.view.systems.forEach((sys) => {
      sys.svg.addEventListener('click', (e) => onClick(e, sys));
      sys.svg.addEventListener('mousemove', (e) => onHover(e, sys));
      sys.svg.addEventListener('mouseleave', () => { $('#hint').textContent = ''; });
    });
    markSelection();
    markPicked();
    placeCaret();
  }

  function markSelection() {
    document.querySelectorAll('.note.selected').forEach((el) => el.classList.remove('selected'));
    if (!state.sel) return;
    state.view.elements.get(`${state.sel.mi}:${state.sel.staff}:${state.sel.i}`)?.classList.add('selected');
  }

  const selected = () => (state.sel ? state.score.measures[state.sel.mi]?.[state.sel.staff][state.sel.i] : null);

  function syncControls() {
    const s = state.score;
    for (const [id, v] of [['title', s.title], ['composer', s.composer], ['tempo', s.tempo], ['timesig', s.timeSig], ['key', s.key], ['instrument', s.instrument]]) {
      const el = $('#' + id);
      if (document.activeElement !== el) el.value = v;
    }
    const ev = selected();
    const cur = ev || state.pen;
    const acc = ev ? (ev.pitches.length && ev.pitches.every((n) => n.acc === ev.pitches[0].acc) ? ev.pitches[0].acc : null) : state.pen.acc;
    const press = (el, on) => el.setAttribute('aria-pressed', String(!!on));
    press($('#add-note'), state.adding === 'note');
    press($('#add-rest'), state.adding === 'rest');
    document.body.classList.toggle('adding', !!state.adding);
    $('#beats').value = `${cur.dur}|${cur.dot ? 1 : 0}`;
    document.querySelectorAll('[data-dur]').forEach((b) => press(b, b.dataset.dur === cur.dur));
    document.querySelectorAll('[data-art]').forEach((b) => press(b, cur.art[b.dataset.art]));
    document.querySelectorAll('[data-acc]').forEach((b) => press(b, String(acc) === b.dataset.acc));
    press($('#dot'), cur.dot);
    press($('#tie'), cur.tie);
    $('#dyn').value = cur.dyn;
    const c = state.cursor;
    let target = `커서: ${c.mi + 1}마디 ${c.staff === 'rh' ? '오른손' : '왼손'} · Backspace: 앞 음표 삭제`;
    if (state.adding) target = `${state.adding === 'rest' ? '쉼표' : '음표'} 추가 중: 커서 자리를 누르면 추가 (Esc: 끄기) · ${target}`;
    if (ev) {
      const used = M.usedTicks(s.measures[state.sel.mi][state.sel.staff]);
      target = `선택한 음표 수정 중 · ${state.sel.mi + 1}마디 ${used / 16} / ${M.capacity(s.timeSig) / 16}박 (Delete/Backspace: 삭제)`;
    }
    $('#palette-target').textContent = target;
    $('#undo').disabled = !state.undo.length;
    $('#redo').disabled = !state.redo.length;
    $('#delete-note').disabled = !ev;
  }

  // ───── 마우스 입력 ─────
  function locate(e, sys) {
    const box = sys.svg.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * sys.width;
    const y = ((e.clientY - box.top) / box.height) * sys.height;
    const m = sys.measures.find((mm) => x >= mm.x0 && x < mm.x1);
    if (!m) return null;
    const staff = y < m.laneY ? 'rh' : 'lh';
    const top = staff === 'rh' ? m.trebleTop : m.bassTop;
    const topPitch = staff === 'rh' ? 38 : 26;
    const [lo, hi] = M.RANGE[staff];
    const p = Math.min(hi, Math.max(lo, topPitch - Math.round((y - top) / 5)));
    let hit = -1, best = 11;
    m[staff].forEach((nx, i) => {
      if (Math.abs(nx - x) < best) { best = Math.abs(nx - x); hit = i; }
    });
    return { m, mi: m.mi, staff, p, x, y, hit };
  }

  const pitchName = (p) => 'CDEFGAB'[p % 7] + Math.floor(p / 7);

  function onHover(e, sys) {
    const at = locate(e, sys);
    $('#hint').textContent = at ? `${at.mi + 1}마디 · ${at.staff === 'rh' ? '오른손' : '왼손'} · ${pitchName(at.p)}` : '';
  }

  function onClick(e, sys) {
    const at = locate(e, sys);
    closeChord();
    const number = e.target.closest('.mnum');
    if (number) { selectMeasure(Number(number.dataset.mi), e); return; }
    if (!at) return;
    // Shift·Ctrl을 누른 클릭은 어디를 눌러도 마디 선택
    if (e.shiftKey || e.ctrlKey || e.metaKey) { selectMeasure(at.mi, e); return; }
    if (e.target.closest('.lane, .chord')) { openChord(e, at, sys); return; }
    const { mi, staff, p, hit } = at;
    const events = state.score.measures[mi][staff];
    const index = at.m[staff].filter((nx) => nx < at.x).length;

    if (!state.adding) {
      // 음표 머리·기둥을 누르면 선택, 그 밖의 곳은 커서를 옮긴다
      const note = e.target.closest('.note');
      if (note) {
        const [a, b, c] = note.dataset.id.split(':');
        select({ mi: Number(a), staff: b, i: Number(c) });
      } else if (hit >= 0 && events[hit].pitches.some((n) => n.p === p)) {
        select({ mi, staff, i: hit });
      } else {
        // 빈 곳: 커서를 옮기고 그 마디를 선택/해제
        setCursor({ mi, staff, i: index });
        selectMeasure(mi, e);
      }
      return;
    }

    // 커서가 이미 있는 자리를 눌러야 추가된다. 다른 자리를 누르면 커서만 옮긴다
    const cur = state.cursor;
    const here = !state.sel && cur.mi === mi && cur.staff === staff;
    const onCaret = here && state.caretX !== null && Math.abs(at.x - state.caretX) <= 5;

    if (hit >= 0 && !onCaret) {
      const ev = events[hit];
      if (!ev.rest && ev.pitches.some((n) => n.p === p)) { select({ mi, staff, i: hit }); return; }
      if (!here || (cur.i !== hit && cur.i !== hit + 1)) { setCursor({ mi, staff, i: index }); return; }
      if (state.adding === 'rest') { select({ mi, staff, i: hit }); return; }
      // 같은 위치의 다른 음높이 → 화음에 추가 (쉼표였다면 음표로)
      change(() => {
        state.cursor = { mi, staff, i: hit + 1 };
        ev.rest = false;
        ev.pitches.push({ p, acc: state.pen.acc });
        ev.pitches.sort((a, b) => a.p - b.p);
      });
      hear(ev);
      return;
    }

    if (!onCaret && !(here && cur.i === index)) { setCursor({ mi, staff, i: index }); return; }
    insert(mi, staff, cur.i, p, state.adding === 'rest');
  }

  function select(sel) {
    state.sel = sel;
    if (sel) state.cursor = { mi: sel.mi, staff: sel.staff, i: sel.i + 1 };
    markSelection();
    syncControls();
    placeCaret();
    const ev = selected();
    if (ev) hear(ev);
  }

  function hear(ev) {
    if (ev.rest) return;
    const list = M.resolvePitches(state.score).get(ev);
    if (list) window.Player.preview(list.map((n) => M.midiOf(n.p, n.alter)), state.score.instrument);
  }

  function insert(mi, staff, index, p, rest = false, length = state.pen) {
    const pen = state.pen;
    const ev = {
      dur: length.dur, dot: length.dot, rest,
      pitches: rest ? [] : [{ p, acc: pen.acc }],
      art: rest ? { ...blankArt(), fermata: pen.art.fermata } : { ...pen.art },
      dyn: rest ? '' : pen.dyn, tie: !rest && pen.tie,
    };
    const cap = M.capacity(state.score.timeSig);
    state.sel = null;
    const ok = change(() => {
      const events = state.score.measures[mi]?.[staff] ?? [];
      if (M.usedTicks(events) + M.eventTicks(ev) > cap) {
        toast('마디에 남은 박자가 부족합니다. 더 짧은 길이를 고르세요.');
        return false;
      }
      if (!state.score.measures[mi]) state.score.measures.push({ ...M.emptyMeasure(state.score.measures.at(-1)), [staff]: events });
      events.splice(index, 0, ev);
      state.cursor = { mi, staff, i: index + 1 };
      // 마지막 마디를 채우면 다음 마디를 자동으로 만든다
      if (mi === state.score.measures.length - 1 && M.usedTicks(events) === cap) state.score.measures.push(M.emptyMeasure(state.score.measures.at(-1)));
    });
    if (ok) {
      // 셈여림은 한 번만 적용
      if (!rest) state.pen.dyn = '';
      syncControls();
      hear(ev);
    }
  }

  // ───── 속성 바꾸기 ─────
  /** 선택한 음표가 있으면 그것을, 없으면 입력 설정을 바꾼다 */
  function edit(apply) {
    const ev = selected();
    if (!ev) { apply(state.pen, false); syncControls(); return; }
    change(() => {
      const copy = JSON.parse(JSON.stringify(ev));
      if (apply(copy, true) === false) return false;
      const events = state.score.measures[state.sel.mi][state.sel.staff];
      let over = M.usedTicks(events) - M.eventTicks(ev) + M.eventTicks(copy) - M.capacity(state.score.timeSig);
      let eaten = 0;
      while (over > 0 && events[state.sel.i + 1 + eaten]?.rest) over -= M.eventTicks(events[state.sel.i + 1 + eaten++]);
      if (over > 0) {
        toast('마디에 남은 박이 부족합니다. 뒤의 음표를 지우거나 줄여 주세요.');
        return false;
      }
      events.splice(state.sel.i, 1 + eaten, copy, ...restsFor(-over * (eaten > 0)));
    });
  }

  /** 주어진 길이를 채우는 쉼표들 */
  function restsFor(ticks) {
    const out = [];
    for (const [dur, len] of Object.entries(M.DUR_TICKS).sort((x, y) => y[1] - x[1])) {
      while (ticks >= len) {
        out.push({ dur, dot: false, rest: true, pitches: [], art: blankArt(), dyn: '', tie: false });
        ticks -= len;
      }
    }
    return out;
  }

  // 고를 수 있는 음표 길이 (4분음표 = 1박), 짧은 것부터
  const LENGTHS = Object.keys(M.DUR_TICKS)
    .flatMap((dur) => [false, true].map((dot) => ({ dur, dot, ticks: M.eventTicks({ dur, dot }) })))
    .sort((x, y) => x.ticks - y.ticks);

  const setLength = ({ dur, dot }) => edit((t) => { t.dur = dur; t.dot = dot; });

  function stepLength(dir) {
    const cur = M.eventTicks(selected() || state.pen);
    const next = dir > 0 ? LENGTHS.find((l) => l.ticks > cur) : [...LENGTHS].reverse().find((l) => l.ticks < cur);
    if (next) setLength(next);
  }

  function toggleAdding(mode) {
    state.adding = state.adding === mode ? false : mode;
    state.sel = null;
    markSelection();
    syncControls();
    placeCaret();
  }

  function deleteSelected() {
    if (!selected()) return;
    const { mi, staff, i } = state.sel;
    state.sel = null;
    change(() => {
      state.score.measures[mi][staff].splice(i, 1);
      state.cursor = { mi, staff, i };
    });
  }

  function movePitch(delta) {
    edit((t, isEvent) => {
      if (!isEvent || t.rest) return false;
      const [lo, hi] = M.RANGE[state.sel.staff];
      if (t.pitches.some((n) => n.p + delta < lo || n.p + delta > hi)) return false;
      t.pitches.forEach((n) => { n.p += delta; });
    });
    const ev = selected();
    if (ev) hear(ev);
  }

  function stepSelection(dir) {
    const { mi, staff, i } = state.sel;
    const flat = [];
    state.score.measures.forEach((m, a) => m[staff].forEach((_, b) => flat.push({ mi: a, staff, i: b })));
    const k = flat.findIndex((f) => f.mi === mi && f.i === i);
    if (flat[k + dir]) select(flat[k + dir]);
  }

  /** 커서 위치에 length를 넣을 자리. 마디 끝에서 자리가 없으면 다음 마디로 */
  function findSlot(length) {
    let { mi, staff, i } = state.cursor;
    const cap = M.capacity(state.score.timeSig);
    const need = M.eventTicks(length);
    if (need > cap) { toast('이 박자에는 너무 긴 길이입니다.'); return null; }
    const full = (k) => k < state.score.measures.length && M.usedTicks(eventsAt(k, staff)) + need > cap;
    if (full(mi)) {
      if (i < eventsAt(mi, staff).length) { toast('마디에 남은 박자가 부족합니다.'); return null; }
      do mi++; while (full(mi));
      i = 0;
    }
    return { mi, staff, i };
  }

  /** 쉼표 단축키·버튼: 커서 위치에 바로 넣는다 */
  function typeRest(dur) {
    const length = { dur, dot: state.pen.dot };
    const slot = findSlot(length);
    if (!slot) return;
    insert(slot.mi, slot.staff, slot.i, 0, true, length);
    placeCaret(true);
  }

  function typeNote(letter) {
    const slot = findSlot(state.pen);
    if (!slot) return;
    const { mi, staff, i } = slot;

    // 직전 음에서 가장 가까운 옥타브를 고른다
    let ref = staff === 'rh' ? 32 : 24;
    const before = state.score.measures.slice(0, mi + 1)
      .flatMap((m, k) => (k === mi ? m[staff].slice(0, i) : m[staff]));
    for (const e of before) if (!e.rest) ref = e.pitches[0].p;
    const step = 'cdefgab'.indexOf(letter);
    let p = step + 7 * Math.round((ref - step) / 7);
    const [lo, hi] = M.RANGE[staff];
    p = Math.min(hi, Math.max(lo, p));

    insert(mi, staff, i, p);
    placeCaret(true);
  }

  // ───── 재생 ─────
  let playingIds = [];
  function highlight(ids) {
    if (ids.join() === playingIds.join()) return;
    playingIds.forEach((id) => state.view.elements.get(id)?.classList.remove('playing'));
    ids.forEach((id) => state.view.elements.get(id)?.classList.add('playing'));
    playingIds = ids;
    state.view.elements.get(ids.find((id) => !id.startsWith('chord:')) ?? ids[0])?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function stopPlay() {
    window.Player.stop();
    if (state.view) highlight([]);
    $('#play').textContent = '▶ 전체 듣기';
    $('#play-range').textContent = '▶ 선택 마디 듣기';
    $('#play-range').disabled = !state.picked.size;
  }

  /** list가 없으면 from 마디부터 끝까지 */
  function play(button, list, from = 0) {
    if (window.Player.playing) { stopPlay(); return; }
    const plan = list ? M.buildSelection(state.score, list) : M.buildPlayback(state.score, from);
    if (!plan.notes.length) { toast('재생할 음표나 코드가 없습니다.'); return; }
    $(button).textContent = '■ 정지';
    $(button).disabled = false;
    window.Player.start(plan, state.score.instrument, { onFrame: highlight, onEnd: stopPlay });
  }

  const playAll = () => play('#play', null);
  const playRange = () => play('#play-range', pickedList());
  /** 스페이스: 선택한 마디 → 선택한 음표의 마디부터 → 전체 */
  function playKey() {
    if (state.picked.size) playRange();
    else play('#play', null, state.sel ? state.sel.mi : 0);
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function replaceScore(score) {
    state.sel = null;
    state.picked.clear();
    window.Versions.add(state.score, 'before'); // 바꾸기 전 악보를 남겨 둔다
    change(() => {
      state.score = score;
      state.cursor = endCursor();
    });
  }

  async function importJson(file) {
    try {
      replaceScore(M.sanitize(JSON.parse(await file.text())));
      toast('악보를 불러왔습니다.');
    } catch (e) {
      toast('파일을 열 수 없습니다: ' + e.message);
    }
  }

  const LOCAL = 'http://localhost:8123/';
  const onServer = location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname);
  const onFile = location.protocol === 'file:';

  async function post(url, body) {
    let response;
    try { response = await fetch(url, { method: 'POST', body }); } catch (e) {
      throw new Error('저장 프로그램이 꺼져 있습니다. ‘createscore 실행.bat’을 다시 실행하세요.');
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  /** index.html을 직접 연 경우: 파일을 쓸 수 없으므로 실행 중인 저장 프로그램으로 악보를 옮긴다 */
  async function moveToServer() {
    try { await fetch(LOCAL + 'api/ping', { mode: 'no-cors' }); } catch (e) {
      toast('저장하려면 createscore 폴더의 ‘createscore 실행.bat’을 더블클릭한 뒤 다시 누르세요.');
      return;
    }
    location.href = LOCAL + '#import=' + encodeURIComponent(JSON.stringify(state.score));
  }

  /** 저장 프로그램으로 옮겨 온 악보 받기 */
  function receiveImport() {
    if (!onServer || !location.hash.startsWith('#import=')) return;
    const data = location.hash.slice('#import='.length);
    window.history.replaceState(null, '', location.pathname);
    try {
      replaceScore(M.sanitize(JSON.parse(decodeURIComponent(data))));
      toast('악보를 가져왔습니다. 저장(Ctrl+S)을 누르면 scores 폴더에 저장됩니다.');
    } catch (e) {
      toast('악보를 가져오지 못했습니다: ' + e.message);
    }
  }

  let saving = false;
  /** scores 폴더에 저장하는 공통 처리. task(dir)에서 dir이 null이면 다운로드로 대신한다 */
  async function withFolder(label, task) {
    if (saving) return;
    saving = true;
    const P = window.ScorePdf;
    try {
      let dir = null;
      if (P.canPickFolder()) {
        dir = await P.getFolder(() => toast('처음 한 번만: createscore 안의 scores 폴더를 선택하세요.'));
        if (!dir) { toast(`${label}을 취소했습니다.`); return; }
      }
      await task(dir);
    } catch (e) {
      console.error(e);
      if (e.name === 'NotFoundError') await P.forgetFolder();
      toast(e.name === 'NotFoundError' ? '저장 폴더를 찾을 수 없습니다. 다시 눌러 선택하세요.' : `${label}에 실패했습니다: ${e.message}`);
    } finally {
      saving = false;
    }
  }

  const stamp = (date) => {
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`;
  };

  async function readText(dir, name) {
    return (await (await dir.getFileHandle(name)).getFile()).text();
  }

  async function serverTask(label, task) {
    if (saving) return;
    saving = true;
    try { await task(); } catch (e) {
      console.error(e);
      toast(`${label}에 실패했습니다: ${e.message}`);
    } finally {
      saving = false;
    }
  }

  const serverSave = () => serverTask('저장', async () => {
    const { name, created } = await post('api/save', JSON.stringify(state.score));
    toast(`${created ? '저장' : '업데이트'}했습니다: scores/${name}`);
  });

  /** 저장: 같은 곡의 파일을 업데이트하고, 내용이 바뀌었으면 history 폴더에도 한 부 남긴다 */
  function saveFile() {
    window.Versions.add(state.score, 'save');
    if (onFile) return moveToServer();
    if (window.Cloud.configured()) {
      if (window.Cloud.user) return cloudSave();
      // 인터넷 주소에서는 저장하려면 로그인이 필요하다
      if (!onServer) return openLogin('저장하려면 로그인하세요.');
    }
    if (onServer) return serverSave();
    const P = window.ScorePdf;
    const score = JSON.parse(JSON.stringify(state.score));
    const base = P.fileName(score.title);
    const text = JSON.stringify(score, null, 1);
    const blob = new Blob([text], { type: 'application/json' });
    return withFolder('저장', async (dir) => {
      if (!dir) {
        download(blob, base + '.score.json');
        toast('이 브라우저는 폴더 저장을 지원하지 않아 다운로드했습니다.');
        return;
      }
      let previous = null;
      const name = await P.write(dir, base, '.score.json', blob, async (candidate) => {
        const old = await readText(dir, candidate);
        let mine = false;
        try { mine = JSON.parse(old).id === score.id; } catch (e) { /* 깨진 파일은 내 것으로 보지 않는다 */ }
        if (mine) previous = old;
        return mine;
      });
      if (previous !== text) {
        const historyDir = await dir.getDirectoryHandle('history', { create: true });
        const songDir = await historyDir.getDirectoryHandle(base, { create: true });
        await P.put(songDir, `${stamp(new Date())}.score.json`, blob);
      }
      toast(`${previous === null ? '저장' : '업데이트'}했습니다: ${dir.name}/${name}`);
    });
  }

  const PDF_OWNERS = 'createscore.pdfOwners';
  const pdfOwners = () => {
    try { return JSON.parse(localStorage.getItem(PDF_OWNERS)) || {}; } catch (e) { return {}; }
  };

  function savePdf() {
    stopPlay();
    if (onFile) return moveToServer();
    if (onServer) {
      window.Versions.add(state.score, 'save');
      return serverTask('PDF 저장', async () => {
        const id = state.score.id;
        await post('api/save', JSON.stringify(state.score));
        const blob = await window.ScorePdf.build(state.score, state.view.systems);
        const { name } = await post(`api/pdf?id=${encodeURIComponent(id)}`, blob);
        toast(`PDF를 저장했습니다: scores/${name}`);
      });
    }
    const P = window.ScorePdf;
    const base = P.fileName(state.score.title);
    const id = state.score.id;
    return withFolder('PDF 저장', async (dir) => {
      const blob = await P.build(state.score, state.view.systems);
      if (!dir) {
        download(blob, base + '.pdf');
        toast('이 브라우저는 폴더 저장을 지원하지 않아 다운로드했습니다.');
        return;
      }
      const owners = pdfOwners();
      const name = await P.write(dir, base, '.pdf', blob, async (candidate) => owners[candidate] === id);
      try { localStorage.setItem(PDF_OWNERS, JSON.stringify({ ...owners, [name]: id })); } catch (e) { /* 다음에 다시 묻는다 */ }
      toast(`${dir.name} 폴더에 PDF를 저장했습니다: ${name}`);
    });
  }

  // ───── 계정 ─────
  const Cloud = window.Cloud;

  /** 계정에 저장한다. 내 PC에서 실행 중이면 scores 폴더에도 함께 저장한다 */
  const cloudSave = () => serverTask('저장', async () => {
    const score = JSON.parse(JSON.stringify(state.score));
    const result = await Cloud.save(score, (when) => confirm(
      `이 곡은 다른 기기에서 ${when.toLocaleString('ko-KR')}에 저장되었습니다. 지금 화면의 악보로 덮어쓸까요?\n(이전 내용은 “내 악보”의 이전 버전에 남습니다)`)).catch((e) => { throw new Error(Cloud.explain(e)); });
    if (result === 'cancelled') { toast('저장을 취소했습니다.'); return; }
    let local = '';
    if (onServer) {
      try { local = ` · scores/${(await post('api/save', JSON.stringify(score))).name}`; } catch (e) { local = ' · PC 저장은 실패'; }
    }
    toast(`${result === 'created' ? '계정에 저장' : '계정에 업데이트'}했습니다: ${score.title}${local}`);
  });

  function onUser(user) {
    $('#login').hidden = !!user;
    $('#logout').hidden = !user;
    $('#my-scores').hidden = !user;
    $('#account-name').textContent = user ? user.email || user.displayName || '' : '';
  }

  const startCloud = () => Cloud.start(onUser);

  async function openLogin(message) {
    if (onFile) { toast('로그인은 인터넷 사이트(github.io)나 ‘createscore 실행.bat’으로 연 화면에서 됩니다.'); return; }
    if (!Cloud.configured()) { toast('계정 기능이 아직 설정되지 않았습니다. “계정 설정 방법.md”를 보세요.'); return; }
    try { await startCloud(); } catch (e) { toast(Cloud.explain(e)); return; }
    if (Cloud.user) return;
    $('#login-message').textContent = message || '';
    $('#login-box').showModal();
  }

  async function account(action, done) {
    $('#login-message').textContent = '처리 중…';
    try {
      await action();
      $('#login-message').textContent = done || '';
      if (Cloud.user) {
        $('#login-box').close();
        $('#password').value = '';
        toast('로그인했습니다. 저장을 누르면 계정에 저장됩니다.');
      }
    } catch (e) {
      $('#login-message').textContent = Cloud.explain(e);
    }
  }

  function openCloudScore(entry, saved) {
    let score;
    try { score = M.sanitize(JSON.parse(saved.data)); } catch (e) { toast('악보를 읽을 수 없습니다.'); return; }
    $('#cloud').close();
    Cloud.opened(entry); // 이전 버전을 열어도 최신 저장 시각을 본 것으로 한다
    replaceScore(score);
    toast(`“${score.title}”을(를) 열었습니다.`);
  }

  function cloudRow(text, buttons) {
    const row = document.createElement('div');
    row.className = 'version';
    const info = document.createElement('span');
    info.textContent = text;
    const group = document.createElement('span');
    for (const [label, action] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => Promise.resolve(action(row)).catch((e) => toast(Cloud.explain(e))));
      group.appendChild(button);
    }
    row.append(info, group);
    return row;
  }

  async function showCloud() {
    const box = $('#cloud-list');
    box.textContent = '불러오는 중…';
    $('#cloud').showModal();
    try {
      const all = await Cloud.list();
      box.textContent = all.length ? '' : '아직 계정에 저장한 악보가 없습니다. 저장(Ctrl+S)을 눌러 보세요.';
      const when = (time) => new Date(time).toLocaleString('ko-KR');
      for (const entry of all) {
        box.appendChild(cloudRow(`${entry.title || '제목 없는 곡'}${entry.composer ? ` · ${entry.composer}` : ''} · ${when(entry.updatedAt)}`, [
          ['열기', () => openCloudScore(entry, entry)],
          ['이전 버전', async (row) => {
            if (row.nextElementSibling?.classList.contains('older')) { row.nextElementSibling.remove(); return; }
            const older = document.createElement('div');
            older.className = 'older';
            const versions = await Cloud.versions(entry.id);
            if (!versions.length) older.textContent = '이전 버전이 없습니다.';
            for (const v of versions) older.appendChild(cloudRow(`${when(v.updatedAt)} · ${v.title}`, [['열기', () => openCloudScore(entry, v)]]));
            row.after(older);
          }],
          ['삭제', async () => {
            if (!confirm(`“${entry.title}”을(를) 계정에서 삭제할까요? 되돌릴 수 없습니다.`)) return;
            await Cloud.remove(entry.id);
            showCloudAgain();
          }],
        ]));
      }
    } catch (e) {
      box.textContent = '목록을 불러오지 못했습니다: ' + Cloud.explain(e);
    }
  }
  function showCloudAgain() {
    $('#cloud').close();
    showCloud();
  }

  // ───── 버전 기록 ─────
  const REASONS = { save: '저장', auto: '자동', before: '바꾸기 전' };

  function showHistory() {
    window.Versions.add(state.score, 'auto');
    const box = $('#history-list');
    box.textContent = '';
    const all = window.Versions.list().reverse();
    if (!all.length) box.textContent = '아직 기록이 없습니다. 음표를 입력하거나 저장하면 쌓입니다.';
    for (const version of all) {
      let score;
      try { score = M.sanitize(JSON.parse(version.data)); } catch (e) { continue; }
      const notes = score.measures.reduce((n, m) => n + m.rh.length + m.lh.length, 0);
      const chords = score.measures.reduce((n, m) => n + m.chords.length, 0);
      const row = document.createElement('div');
      row.className = 'version';
      const info = document.createElement('span');
      info.textContent = `${new Date(version.time).toLocaleString('ko-KR')} · ${REASONS[version.reason] || ''} · ${score.title} · ${score.measures.length}마디, 음표 ${notes}개, 코드 ${chords}개`;
      const button = document.createElement('button');
      button.textContent = '복구';
      button.addEventListener('click', () => {
        $('#history').close();
        replaceScore(score);
        toast('복구했습니다. 되돌리기로 취소할 수 있습니다.');
      });
      row.append(info, button);
      box.appendChild(row);
    }
    $('#history').showModal();
  }

  // ───── 이벤트 연결 ─────
  for (const i of window.Player.INSTRUMENTS) $('#instrument').add(new Option(i.name, i.id));
  $('#instrument').addEventListener('change', (e) => {
    change(() => { state.score.instrument = e.target.value; });
    e.target.blur();
    window.Player.preview([60, 64, 67], state.score.instrument);
  });
  for (const t of M.TIME_SIGS) $('#timesig').add(new Option(t, t));
  const keyLabel = (n) => (n === 0 ? '조표 없음' : n > 0 ? `♯ ${n}개` : `♭ ${-n}개`);
  Object.entries(M.KEYS).sort((a, b) => a[1] - b[1]).forEach(([k, n]) => {
    $('#key').add(new Option(`${k.replace('#', '♯').replace(/^(.)b$/, '$1♭')} 장조 (${keyLabel(n)})`, k));
  });

  let textBefore = null;
  for (const id of ['title', 'composer']) {
    const el = $('#' + id);
    el.addEventListener('focus', () => { textBefore = JSON.stringify(state.score); });
    el.addEventListener('input', () => {
      state.score[id] = el.value;
      $('#print-' + id).textContent = el.value;
      save();
    });
    el.addEventListener('change', () => {
      if (textBefore) remember(textBefore);
      textBefore = JSON.stringify(state.score);
      syncControls();
    });
  }
  $('#tempo').addEventListener('change', (e) => {
    change(() => { state.score.tempo = Math.min(300, Math.max(20, Number(e.target.value) || 100)); });
    e.target.value = state.score.tempo;
  });
  $('#key').addEventListener('change', (e) => change(() => { state.score.key = e.target.value; }));
  $('#timesig').addEventListener('change', (e) => {
    const next = e.target.value;
    const over = state.score.measures.findIndex((m) => M.STAFFS.some((s) => M.usedTicks(m[s]) > M.capacity(next)));
    if (over >= 0) {
      toast(`${over + 1}마디의 음표가 ${next} 박자를 넘습니다. 먼저 줄여 주세요.`);
      e.target.value = state.score.timeSig;
      return;
    }
    const late = state.score.measures.findIndex((m) => m.chords.some((x) => x.t >= M.capacity(next)));
    if (late >= 0) {
      toast(`${late + 1}마디의 코드가 ${next} 박자를 벗어납니다. 먼저 옮기거나 지워 주세요.`);
      e.target.value = state.score.timeSig;
      return;
    }
    change(() => { state.score.timeSig = next; });
  });

  $('#add-note').addEventListener('click', () => toggleAdding('note'));
  $('#add-rest').addEventListener('click', () => toggleAdding('rest'));
  document.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', () => typeRest(b.dataset.rest)));
  const BEAT_NAMES = { w: '온', h: '2분', q: '4분', 8: '8분', 16: '16분', 32: '32분' };
  for (const l of LENGTHS) {
    const name = `${l.dot ? '점' : ''}${BEAT_NAMES[l.dur]}음표`;
    $('#beats').add(new Option(`${l.ticks / 16}박 (${name})`, `${l.dur}|${l.dot ? 1 : 0}`));
  }
  $('#beats').addEventListener('change', (e) => {
    const [dur, dot] = e.target.value.split('|');
    setLength({ dur, dot: dot === '1' });
    syncControls();
    e.target.blur();
  });
  $('#shorter').addEventListener('click', () => stepLength(-1));
  $('#longer').addEventListener('click', () => stepLength(1));
  document.querySelectorAll('[data-dur]').forEach((b) => b.addEventListener('click', () => edit((t) => { t.dur = b.dataset.dur; })));
  document.querySelectorAll('[data-art]').forEach((b) => b.addEventListener('click', () => edit((t) => {
    t.art[b.dataset.art] = !t.art[b.dataset.art];
  })));
  document.querySelectorAll('[data-acc]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.acc === 'null' ? null : Number(b.dataset.acc);
    edit((t, isEvent) => {
      if (isEvent) t.pitches.forEach((n) => { n.acc = v; });
      else t.acc = v;
    });
    const ev = selected();
    if (ev) hear(ev);
  }));
  $('#dot').addEventListener('click', () => edit((t) => { t.dot = !t.dot; }));
  $('#tie').addEventListener('click', () => edit((t, isEvent) => {
    if (isEvent && t.rest) return false;
    t.tie = !t.tie;
  }));
  $('#dyn').addEventListener('change', (e) => { edit((t) => { t.dyn = e.target.value; }); e.target.blur(); });
  $('#delete-note').addEventListener('click', deleteSelected);

  $('#add-measure').addEventListener('click', () => change(() => {
    const at = state.sel ? state.sel.mi + 1 : state.score.measures.length;
    state.score.measures.splice(at, 0, M.emptyMeasure(state.score.measures[at - 1]));
    state.sel = null;
    state.picked.clear();
  }));
  $('#remove-measure').addEventListener('click', () => change(() => {
    if (state.score.measures.length === 1) return false;
    window.Versions.add(state.score, 'before');
    const at = state.sel ? state.sel.mi : state.score.measures.length - 1;
    state.score.measures.splice(at, 1);
    state.sel = null;
    state.picked.clear();
  }));

  $('#undo').addEventListener('click', () => history(state.undo, state.redo));
  $('#redo').addEventListener('click', () => history(state.redo, state.undo));
  $('#play').addEventListener('click', playAll);
  $('#transpose-down').addEventListener('click', () => transpose(() => -1));
  $('#transpose-up').addEventListener('click', () => transpose(() => 1));
  $('#transpose-reset').addEventListener('click', () => transpose((mi) => -state.score.measures[mi].shift));
  $('#clear-picked').addEventListener('click', clearPicked);
  $('#play-range').addEventListener('click', playRange);
  $('#copy-measures').addEventListener('click', copyPicked);
  $('#paste-measures').addEventListener('click', pasteClip);
  $('#chord-pop').addEventListener('submit', (e) => { e.preventDefault(); setChord($('#chord-input').value); });
  $('#chord-delete').addEventListener('click', () => setChord(''));
  $('#chord-pop').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeChord(); return; }
    // 코드를 고르자마자(글자가 통째로 선택된 상태) Backspace/Delete를 누르면 코드를 지운다
    const input = $('#chord-input');
    const untouched = input.value && input.value === input.defaultValue && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    if ((e.key === 'Backspace' || e.key === 'Delete') && untouched) {
      e.preventDefault();
      setChord('');
    }
  });
  $('#new').addEventListener('click', () => {
    if (confirm('새 악보를 만들까요? (되돌리기로 복구할 수 있습니다)')) replaceScore(M.newScore());
  });
  $('#example').addEventListener('click', () => {
    if (confirm('예제 곡을 불러올까요? (되돌리기로 복구할 수 있습니다)')) replaceScore(M.sanitize(window.exampleScore()));
  });
  $('#export').addEventListener('click', saveFile);
  $('#login').addEventListener('click', () => openLogin());
  $('#logout').addEventListener('click', () => Cloud.signOut().then(() => toast('로그아웃했습니다.')));
  $('#my-scores').addEventListener('click', showCloud);
  $('#cloud-close').addEventListener('click', () => $('#cloud').close());
  $('#login-close').addEventListener('click', () => $('#login-box').close());
  $('#google-login').addEventListener('click', () => account(Cloud.signInGoogle));
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    account(() => Cloud.signIn($('#email').value, $('#password').value));
  });
  $('#signup').addEventListener('click', () => {
    if ($('#login-form').reportValidity()) account(() => Cloud.signUp($('#email').value, $('#password').value));
  });
  $('#reset-password').addEventListener('click', () => {
    if ($('#email').reportValidity()) account(() => Cloud.resetPassword($('#email').value), '비밀번호 재설정 메일을 보냈습니다.');
  });
  $('#versions').addEventListener('click', showHistory);
  $('#history-close').addEventListener('click', () => $('#history').close());
  window.addEventListener('pagehide', () => window.Versions.add(state.score, 'auto'));
  $('#import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', (e) => {
    if (e.target.files[0]) importJson(e.target.files[0]);
    e.target.value = '';
  });
  $('#pdf').addEventListener('click', savePdf);

  // 버튼을 누른 뒤에도 스페이스가 재생으로 동작하도록 포커스를 남기지 않는다
  document.addEventListener('click', (e) => e.target.closest('button')?.blur());

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) saveFile();
      return;
    }
    if (document.querySelector('dialog[open]') || e.target.closest('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    const code = e.code; // 한글 입력 상태에서도 동작하도록 물리 키를 사용
    const letter = /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : k;
    if (e.ctrlKey || e.metaKey) {
      if (letter === 'z') { e.preventDefault(); e.shiftKey ? history(state.redo, state.undo) : history(state.undo, state.redo); }
      else if (letter === 'y') { e.preventDefault(); history(state.redo, state.undo); }
      // 화면의 글자를 끌어서 선택한 경우에는 브라우저의 복사를 그대로 둔다
      else if (letter === 'c' && !String(window.getSelection())) { e.preventDefault(); copyPicked(); }
      else if (letter === 'v') { e.preventDefault(); pasteClip(); }
      return;
    }
    if (e.altKey) return;
    const durKeys = { 1: 'w', 2: 'h', 3: 'q', 4: '8', 5: '16', 6: '32' };
    const digit = /^Digit([1-6])$/.exec(code);
    if (e.shiftKey && digit) { e.preventDefault(); typeRest(durKeys[digit[1]]); }
    else if (durKeys[k]) edit((t) => { t.dur = durKeys[k]; });
    else if (k === '.') edit((t) => { t.dot = !t.dot; });
    else if (letter === 'r') toggleAdding('rest');
    else if (letter === 't') $('#tie').click();
    else if (letter === 'n') toggleAdding('note');
    else if ('abcdefg'.includes(letter) && letter.length === 1) {
      if (state.adding === 'note') typeNote(letter);
      else toast('‘음표 추가’를 켜면 입력할 수 있습니다. (N 키)');
    }
    else if (k === ' ') { e.preventDefault(); playKey(); }
    else if (k === 'escape') {
      closeChord();
      if (state.sel) select(null);
      else if (state.picked.size) clearPicked();
      else if (state.adding) toggleAdding(state.adding);
    }
    else if (k === 'delete' || k === 'backspace') {
      e.preventDefault();
      if (state.sel) deleteSelected();
      else deleteAtCursor(k === 'backspace' ? -1 : 1);
    }
    else if (k === 'arrowup' && state.sel) { e.preventDefault(); movePitch(e.shiftKey ? 7 : 1); }
    else if (k === 'arrowdown' && state.sel) { e.preventDefault(); movePitch(e.shiftKey ? -7 : -1); }
    else if (k === 'arrowleft' && state.sel) { e.preventDefault(); stepSelection(-1); }
    else if (k === 'arrowright' && state.sel) { e.preventDefault(); stepSelection(1); }
    else if (k === 'arrowleft') { e.preventDefault(); moveCursor(-1); }
    else if (k === 'arrowright') { e.preventDefault(); moveCursor(1); }
    else if (k === 'arrowup') { e.preventDefault(); switchStaff('rh'); }
    else if (k === 'arrowdown') { e.preventDefault(); switchStaff('lh'); }
  });

  state.cursor = endCursor();
  save();
  window.Versions.add(state.score, 'auto');
  draw();
  syncControls();
  receiveImport();
  if (Cloud.configured() && !onFile) startCloud().catch((e) => toast(Cloud.explain(e)));
})();
