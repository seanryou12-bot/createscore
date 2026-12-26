// 예제 곡: 작은 별 (전래 선율)
(function (root) {
  'use strict';
  const P = (name) => Number(name[1]) * 7 + 'CDEFGAB'.indexOf(name[0]);
  const n = (names, dur = 'q', extra = {}) => {
    const { art = [], ...rest } = extra;
    return {
      dur, dot: false, rest: false, tie: false, dyn: '',
      pitches: names.split(' ').map((s) => ({ p: P(s), acc: null })),
      art: Object.fromEntries(art.map((a) => [a, true])),
      ...rest,
    };
  };
  const bass = (a, b) => [a, b, a, b].map((x) => n(x, '8'));

  root.exampleScore = () => ({
    title: '작은 별', composer: '전래 동요', tempo: 100, timeSig: '4/4', key: 'C',
    measures: [
      { rh: [n('C4', 'q', { dyn: 'mf' }), n('C4'), n('G4'), n('G4')], lh: [...bass('C3', 'G3'), ...bass('E3', 'G3')] },
      { rh: [n('A4', 'q', { art: ['accent'] }), n('A4'), n('G4', 'h')], lh: [...bass('F3', 'A3'), ...bass('E3', 'G3')] },
      { rh: [n('F4'), n('F4'), n('E4'), n('E4')], lh: [...bass('D3', 'A3'), ...bass('C3', 'G3')] },
      { rh: [n('D4', 'q', { art: ['staccato'] }), n('D4', 'q', { art: ['staccato'] }), n('C4', 'h', { art: ['fermata'] })], lh: [n('G2 G3', 'h'), n('C3 E3 G3', 'h', { art: ['fermata'] })] },
    ],
  });
})(this);
