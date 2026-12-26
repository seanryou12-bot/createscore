// 브라우저에 보관하는 버전 기록 (복구용)
(function (root) {
  'use strict';
  const KEY = 'createscore.history';
  const LIMIT = 100;

  function list() {
    try {
      const data = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(data) ? data : [];
    } catch (e) { return []; }
  }

  /** 음표도 코드도 없는 악보는 남기지 않는다 */
  const blank = (score) => score.measures.every((m) => !m.rh.length && !m.lh.length && !m.chords.length);

  /** reason: 'save' | 'auto' | 'before' */
  function add(score, reason) {
    if (blank(score)) return;
    const data = JSON.stringify(score);
    const all = list();
    const last = all[all.length - 1];
    if (last && last.data === data) {
      if (reason !== 'save') return;
      all.pop();
    }
    all.push({ time: Date.now(), reason, data });
    while (all.length > LIMIT) all.shift();
    // 저장 공간이 부족하면 오래된 것부터 버린다
    while (all.length) {
      try { localStorage.setItem(KEY, JSON.stringify(all)); return; } catch (e) { all.shift(); }
    }
  }

  const lastTime = () => list().pop()?.time ?? 0;

  root.Versions = { list, add, lastTime };
})(this);
