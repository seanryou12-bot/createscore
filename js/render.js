// VexFlow로 큰보표(grand staff) 악보를 그린다
(function (root) {
  'use strict';
  const M = root.Model;
  const VF = root.Vex.Flow;

  const WIDTH = 760;      // 악보 논리 너비 (A4 인쇄 폭에 맞춰 축소됨)
  const LEFT = 24;
  const RIGHT = 8;
  const MIN_MEASURE = 150;
  const ACC_SIGN = { '-1': 'b', 0: 'n', 1: '#' };
  const CLEF = { rh: 'treble', lh: 'bass' };
  const ART_CODE = { accent: 'a>', staccato: 'a.', tenuto: 'a-', marcato: 'a^' };

  function ghostsFor(ticks) {
    const out = [];
    for (const [dur, t] of Object.entries(M.DUR_TICKS).sort((a, b) => b[1] - a[1])) {
      while (ticks >= t) { out.push(new VF.GhostNote({ duration: dur })); ticks -= t; }
    }
    return out;
  }

  function makeNote(ev, staff, pitches) {
    const clef = CLEF[staff];
    const opts = {
      clef,
      duration: ev.dur + (ev.dot ? 'd' : '') + (ev.rest ? 'r' : ''),
      keys: ev.rest
        ? [staff === 'rh' ? (ev.dur === 'w' ? 'd/5' : 'b/4') : (ev.dur === 'w' ? 'f/3' : 'd/3')]
        : pitches.map(({ p, alter }) => `${M.STEPS[p % 7]}${alter === 1 ? '#' : alter === -1 ? 'b' : ''}/${Math.floor(p / 7)}`),
      auto_stem: true,
    };
    const note = new VF.StaveNote(opts);
    if (ev.dot) VF.Dot.buildAndAttach([note], { all: true });
    if (!ev.rest) {
      pitches.forEach(({ acc, tiedFrom }, i) => {
        if (acc !== null && !tiedFrom) note.addModifier(new VF.Accidental(ACC_SIGN[acc]), i);
      });
    }
    return note;
  }

  function decorate(note, ev) {
    const above = VF.Modifier.Position.ABOVE;
    const below = VF.Modifier.Position.BELOW;
    const stemUp = note.getStemDirection() === 1;
    for (const [name, code] of Object.entries(ART_CODE)) {
      if (!ev.art[name]) continue;
      const pos = name === 'marcato' || ev.rest || !stemUp ? above : below;
      note.addModifier(new VF.Articulation(code).setPosition(pos), 0);
    }
    if (ev.art.fermata) note.addModifier(new VF.Articulation('a@a').setPosition(above), 0);
    if (ev.dyn) {
      const text = new VF.Annotation(ev.dyn)
        .setFont('Times New Roman', 14, 'bold', 'italic')
        .setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM);
      note.addModifier(text, 0);
    }
  }

  const keyName = (key) => `${key.replace('#', '♯').replace(/^(.)b$/, '$1♭')}장조`;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(parent, tag, attrs, text) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  const SIGN = { '-2': 'bb', '-1': 'b', 0: 'n', 1: '#', 2: '##' };
  const PIECES = Object.keys(M.DUR_TICKS)
    .flatMap((dur) => [true, false].map((dot) => ({ dur, dot, ticks: M.eventTicks({ dur, dot }) })))
    .sort((a, b) => b.ticks - a.ticks);

  /** 코드 구간들을 음표로 만든다. 한 음표로 못 적는 길이는 나눠서 붙임줄로 잇는다 */
  function chordNotes(key, segments) {
    const tickables = [], notes = [], ties = [];
    const carried = {}; // 마디 안에서 유지되는 임시표
    let tick = 0;
    for (const seg of segments) {
      tickables.push(...ghostsFor(seg.t - tick));
      const chord = M.parseChord(seg.name);
      let left = seg.end - seg.t;
      let previous = null;
      while (left > 0) {
        const piece = PIECES.find((x) => x.ticks <= left);
        if (!piece) break;
        const note = new VF.StaveNote({
          clef: 'bass', auto_stem: true,
          duration: piece.dur + (piece.dot ? 'd' : ''),
          keys: chord.notes.map(({ p, alter }) => {
            const sign = alter ? SIGN[alter] : '';
            return `${M.STEPS[p % 7]}${sign}/${Math.floor(p / 7)}`;
          }),
        });
        if (piece.dot) VF.Dot.buildAndAttach([note], { all: true });
        if (!previous) {
          chord.notes.forEach(({ p, alter }, i) => {
            const current = p in carried ? carried[p] : M.keyAlter(key, p % 7);
            if (alter !== current) note.addModifier(new VF.Accidental(SIGN[alter]), i);
            carried[p] = alter;
          });
        } else {
          const indices = chord.notes.map((_, i) => i);
          ties.push({ first_note: previous, last_note: note, first_indices: indices, last_indices: indices });
        }
        previous = note;
        notes.push(note);
        tickables.push(note);
        left -= piece.ticks;
      }
      tick = seg.end;
    }
    return { tickables, notes, ties };
  }

  function buildMeasure(score, mi, resolved, segments) {
    const [num, den] = score.timeSig.split('/').map(Number);
    const cap = M.capacity(score.timeSig);
    const out = {};
    for (const staff of M.STAFFS) {
      const events = score.measures[mi][staff];
      let notes, tickables, beams = [];
      if (!events.length && staff === 'lh' && segments[mi].length) {
        const chords = chordNotes(M.keyOf(score, mi), segments[mi]);
        notes = [];
        tickables = chords.tickables;
        out.chords = chords;
      } else if (!events.length) {
        const rest = new VF.StaveNote({
          clef: CLEF[staff], keys: [staff === 'rh' ? 'd/5' : 'f/3'], duration: 'wr', align_center: true,
        });
        notes = [];
        tickables = [rest];
        out[staff + 'Empty'] = rest;
      } else {
        notes = events.map((ev) => makeNote(ev, staff, resolved.get(ev)));
        beams = VF.Beam.generateBeams(notes, { groups: VF.Beam.getDefaultBeamGroups(score.timeSig) });
        notes.forEach((n, i) => decorate(n, events[i]));
        tickables = [...notes, ...ghostsFor(cap - M.usedTicks(events))];
      }
      const voice = new VF.Voice({ num_beats: num, beat_value: den }).setMode(VF.Voice.Mode.SOFT);
      voice.addTickables(tickables);
      out[staff] = { notes, voice, beams };
    }
    return out;
  }

  function makeStaves(score, x, width, mi, systemStart, trebleY, bassY) {
    const key = M.keyOf(score, mi);
    const before = mi > 0 ? M.keyOf(score, mi - 1) : key;
    const treble = new VF.Stave(x, trebleY, width);
    const bass = new VF.Stave(x, bassY, width);
    if (systemStart) {
      treble.addClef('treble');
      bass.addClef('bass');
    }
    // 조가 바뀌는 곳에는 이전 조표를 제자리표로 지우고 새 조표를 쓴다
    if (key !== before) {
      treble.addKeySignature(key, before);
      bass.addKeySignature(key, before);
    } else if (systemStart && key !== 'C') {
      treble.addKeySignature(key);
      bass.addKeySignature(key);
    }
    if (systemStart && mi === 0) { treble.addTimeSignature(score.timeSig); bass.addTimeSignature(score.timeSig); }
    VF.Stave.formatBegModifiers([treble, bass]);
    return [treble, bass];
  }

  function headWidth(score, mi, systemStart = true) {
    const [t] = makeStaves(score, 0, 300, mi, systemStart, 0, 0);
    return t.getNoteStartX() - t.getX();
  }

  function minWidth(score, mi, resolved, segments) {
    const b = buildMeasure(score, mi, resolved, segments);
    const f = new VF.Formatter();
    f.joinVoices([b.rh.voice]).joinVoices([b.lh.voice]);
    const w = f.preCalculateMinTotalWidth([b.rh.voice, b.lh.voice]);
    // 코드 4칸에 이름이 들어갈 만큼 넓힌다
    const longest = Math.max(0, ...(score.measures[mi].chords || []).map((x) => x.name.length));
    return Math.max(MIN_MEASURE, Math.ceil(w) + 36, longest ? (longest * 9 + 8) * 4 + 16 : 0);
  }

  function layout(score, resolved, segments) {
    const avail = WIDTH - LEFT - RIGHT;
    const systems = [];
    let cur = null;
    score.measures.forEach((_, mi) => {
      let w = minWidth(score, mi, resolved, segments);
      // 줄 중간에서 조가 바뀌면 조표 자리만큼 더 필요하다
      const keyRoom = mi > 0 && M.keyOf(score, mi) !== M.keyOf(score, mi - 1) ? headWidth(score, mi, false) : 0;
      if (cur && cur.total + w + keyRoom <= avail) w += keyRoom;
      else {
        const head = headWidth(score, mi);
        cur = { head, total: head, items: [] };
        systems.push(cur);
      }
      cur.items.push({ mi, w });
      cur.total += w;
    });
    systems.forEach((s, i) => {
      const body = s.total - s.head;
      let scale = (avail - s.head) / body;
      // 마지막 줄은 억지로 늘리지 않는다
      if (i === systems.length - 1 && scale > 1.35) scale = 1;
      s.items.forEach((it) => { it.w *= scale; });
    });
    return systems;
  }

  function verticalRoom(score, items) {
    let hiR = 38, loR = 30, hiL = 26, loL = 18;
    for (const { mi } of items) {
      for (const ev of score.measures[mi].rh) for (const n of ev.pitches) { hiR = Math.max(hiR, n.p); loR = Math.min(loR, n.p); }
      for (const ev of score.measures[mi].lh) for (const n of ev.pitches) { hiL = Math.max(hiL, n.p); loL = Math.min(loL, n.p); }
    }
    const low = Math.max(0, (30 - loR) * 5 - 15);
    return {
      top: Math.max(0, (hiR - 38) * 5 - 15),
      low,
      mid: low + Math.max(0, (hiL - 26) * 5 - 15),
      bottom: Math.max(0, (18 - loL) * 5 - 15),
    };
  }

  /**
   * container에 악보를 그리고 클릭/재생에 필요한 위치 정보를 돌려준다.
   * 반환: { systems: [{svg, width, height, measures}], elements: Map(id -> SVGElement) }
   */
  function render(container, score) {
    container.textContent = '';
    const resolved = M.resolvePitches(score);
    const elements = new Map();
    const systems = [];
    const ties = { rh: null, lh: null }; // 다음 음과 이어야 하는 음표
    const segments = M.chordSegments(score);
    const cap = M.capacity(score.timeSig);

    for (const sys of layout(score, resolved, segments)) {
      const room = verticalRoom(score, sys.items);
      const trebleY = 9 + room.top;
      const bassY = trebleY + 140 + room.mid;
      const height = bassY + 120 + room.bottom;

      const div = document.createElement('div');
      div.className = 'system';
      container.appendChild(div);
      const renderer = new VF.Renderer(div, VF.Renderer.Backends.SVG);
      renderer.resize(WIDTH, height);
      const ctx = renderer.getContext();
      const svg = div.querySelector('svg');
      svg.setAttribute('viewBox', `0 0 ${WIDTH} ${height}`);
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.removeAttribute('style');

      const info = { svg, width: WIDTH, height, measures: [] };
      const drawn = { rh: [], lh: [] };
      const laneY = trebleY + 40 + 95 + room.low; // 두 보표 사이 코드 줄
      let x = LEFT;

      sys.items.forEach(({ mi, w }, k) => {
        const start = k === 0;
        const width = w + (start ? sys.head : 0);
        const [treble, bass] = makeStaves(score, x, width, mi, start, trebleY, bassY);
        treble.setContext(ctx).draw();
        bass.setContext(ctx).draw();
        if (start) {
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.BRACE).setContext(ctx).draw();
          new VF.StaveConnector(treble, bass).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
        }
        const endType = mi === score.measures.length - 1
          ? VF.StaveConnector.type.BOLD_DOUBLE_RIGHT : VF.StaveConnector.type.SINGLE_RIGHT;
        new VF.StaveConnector(treble, bass).setType(endType).setContext(ctx).draw();
        const b = buildMeasure(score, mi, resolved, segments);
        const noteStart = Math.max(treble.getNoteStartX(), bass.getNoteStartX());
        treble.setNoteStartX(noteStart);
        bass.setNoteStartX(noteStart);
        const f = new VF.Formatter();
        f.joinVoices([b.rh.voice]).joinVoices([b.lh.voice]);
        f.format([b.rh.voice, b.lh.voice], Math.max(40, x + width - noteStart - 16));

        const measure = {
          mi, x0: x, x1: x + width, noteStart,
          trebleTop: treble.getYForLine(0), bassTop: bass.getYForLine(0),
          rh: [], lh: [], laneY, top: trebleY + 14, bottom: bassY + 92,
        };
        for (const [staff, stave] of [['rh', treble], ['lh', bass]]) {
          b[staff].voice.draw(ctx, stave);
          b[staff].beams.forEach((beam) => beam.setContext(ctx).draw());
          const empty = b[staff + 'Empty'];
          if (empty) empty.getSVGElement()?.classList.add('placeholder');
          if (staff === 'lh' && b.chords) {
            b.chords.notes.forEach((note) => note.getSVGElement()?.classList.add('ghost'));
            const group = ctx.openGroup();
            group.classList.add('ghost');
            b.chords.ties.forEach((tie) => new VF.StaveTie(tie).setContext(ctx).draw());
            ctx.closeGroup();
          }
          b[staff].notes.forEach((note, i) => {
            const ev = score.measures[mi][staff][i];
            const id = `${mi}:${staff}:${i}`;
            const el = note.getSVGElement();
            if (el) { el.classList.add('note'); el.dataset.id = id; elements.set(id, el); }
            measure[staff].push(note.getNoteHeadBeginX() + (note.getNoteHeadEndX() - note.getNoteHeadBeginX()) / 2);
            drawn[staff].push({ note, ev, resolved: resolved.get(ev) });
          });
        }
        // 코드 줄: 마디를 4칸으로 나눈다
        const laneStart = noteStart - 4;
        const laneWidth = x + width - 3 - laneStart;
        for (let slot = 0; slot < 4; slot++) {
          svgEl(svg, 'rect', {
            class: 'lane', 'data-t': (cap / 4) * slot,
            x: laneStart + (laneWidth / 4) * slot, y: laneY - 11, width: laneWidth / 4, height: 22,
          });
        }
        (score.measures[mi].chords || []).forEach((chord, n) => {
          const label = svgEl(svg, 'text', {
            class: 'chord', x: laneStart + 3 + (laneWidth * chord.t) / cap, y: laneY + 5, 'data-tick': chord.t,
          }, chord.name.replace(/#/g, '♯').replace(/(^|\/)([A-G])b/g, '$1$2♭'));
          elements.set(`chord:${mi}:${n}`, label);
        });
        measure.laneStart = laneStart;
        measure.laneWidth = laneWidth;
        // 조옮김 표시: 값이 바뀌는 마디에만
        const now = score.measures[mi], prev = score.measures[mi - 1];
        const key = M.keyOf(score, mi);
        if (prev ? now.shift !== prev.shift || key !== M.keyOf(score, mi - 1) && now.shift !== 0 : now.shift !== 0) {
          const head = now.shift ? `${now.shift > 0 ? '+' : ''}${now.shift}키` : '원키';
          svgEl(svg, 'text', { class: 'transpose', x: x + 4, y: treble.getYForLine(0) - 33 }, `${head} · ${keyName(key)}`);
        }
        // 마디 번호: 누르면 마디 선택
        const num = svgEl(svg, 'g', { class: 'mnum', 'data-mi': mi });
        svgEl(num, 'rect', { x: x + 1, y: treble.getYForLine(0) - 30, width: 26, height: 16, rx: 4 });
        svgEl(num, 'text', { x: x + 14, y: treble.getYForLine(0) - 18 }, String(mi + 1));
        // 박자 현황 (편집 화면에만 표시): 오른손은 위, 왼손은 아래
        for (const [staff, countY] of [['rh', treble.getYForLine(0) - 18], ['lh', bass.getYForLine(4) + 30 + room.bottom]]) {
          const used = M.usedTicks(score.measures[mi][staff]);
          const chordOnly = staff === 'lh' && !used && segments[mi].length;
          const state = used >= cap ? 'full' : used ? 'partial' : 'empty';
          const text = chordOnly ? '코드 반주'
            : used >= cap ? `${used / 16}/${cap / 16}박 ✓`
              : `${used / 16}/${cap / 16}박 · ${(cap - used) / 16} 남음`;
          svgEl(svg, 'text', { class: `count ${state}`, x: x + width - 5, y: countY }, text);
        }
        info.measures.push(measure);
        x += width;
      });

      // 붙임줄 (줄이 바뀌면 둘로 나눠 그린다)
      for (const staff of M.STAFFS) {
        const list = drawn[staff];
        const tie = (first, last, firstIdx, lastIdx) => new VF.StaveTie({
          first_note: first, last_note: last, first_indices: firstIdx, last_indices: lastIdx,
        }).setContext(ctx).draw();
        list.forEach((cur, i) => {
          const before = i === 0 ? ties[staff] : list[i - 1];
          if (!before || !before.ev.tie || before.ev.rest || cur.ev.rest) return;
          const a = [], c = [];
          before.resolved.forEach((n, ai) => {
            const ci = cur.resolved.findIndex((m) => m.p === n.p && m.alter === n.alter);
            if (ci >= 0) { a.push(ai); c.push(ci); }
          });
          if (!a.length) return;
          if (i === 0) tie(null, cur.note, c, c);
          else tie(before.note, cur.note, a, c);
        });
        const tail = list[list.length - 1];
        if (tail && tail.ev.tie && !tail.ev.rest) {
          const idx = tail.resolved.map((_, n) => n);
          tie(tail.note, null, idx, idx);
        }
        ties[staff] = tail || null;
      }
      systems.push(info);
    }
    return { systems, elements };
  }

  root.ScoreRender = { render, svgEl, keyName };
})(this);
