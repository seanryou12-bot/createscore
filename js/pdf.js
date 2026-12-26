// 화면의 악보를 A4 PDF로 만들고 scores 폴더에 저장한다
(function (root) {
  'use strict';

  // ───── PDF 만들기 (300dpi 흑백, 무손실) ─────
  const PAGE_W = 2480, PAGE_H = 3508;      // A4 @ 300dpi
  const MARGIN_X = 142, MARGIN_Y = 165;    // 약 12mm, 14mm
  const BODY_W = PAGE_W - MARGIN_X * 2;
  const BODY_H = PAGE_H - MARGIN_Y * 2;
  const FONT = '"Malgun Gothic", sans-serif';

  /** 화면용 SVG를 인쇄용 이미지로 바꾼다 */
  function toImage(system, width, height) {
    const svg = system.svg.cloneNode(true);
    svg.querySelectorAll('.lane, .range, .caret, .count, .ghost').forEach((el) => el.remove());
    const set = (selector, attrs) => svg.querySelectorAll(selector).forEach((el) => {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    });
    // 스타일시트가 적용되지 않으므로 직접 지정
    set('.chord', { 'font-family': 'Arial, sans-serif', 'font-size': 15, 'font-weight': 'bold', fill: '#000', stroke: 'none' });
    set('.transpose', { 'font-family': FONT, 'font-size': 11, 'font-weight': 'bold', fill: '#000', stroke: 'none' });
    set('.mnum rect', { fill: 'none', stroke: 'none' });
    set('.mnum text', { 'font-family': 'Arial, sans-serif', 'font-size': 11, 'text-anchor': 'middle', fill: '#333', stroke: 'none' });
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    return image.decode().then(() => image);
  }

  async function drawPages(score, systems) {
    const pages = [];
    let ctx, y;
    const newPage = () => {
      const canvas = document.createElement('canvas');
      canvas.width = PAGE_W;
      canvas.height = PAGE_H;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
      ctx.fillStyle = '#000';
      pages.push(canvas);
      y = MARGIN_Y;
    };
    newPage();

    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    ctx.font = `bold 84px ${FONT}`;
    ctx.fillText(score.title, PAGE_W / 2, y, BODY_W);
    y += 130;
    ctx.textAlign = 'right';
    ctx.font = `44px ${FONT}`;
    ctx.fillText(score.composer, PAGE_W - MARGIN_X, y, BODY_W);
    y += 110;

    for (const system of systems) {
      const scale = Math.min(BODY_W / system.width, BODY_H / system.height);
      const w = Math.round(system.width * scale);
      const h = Math.round(system.height * scale);
      const image = await toImage(system, w, h);
      if (y + h > PAGE_H - MARGIN_Y && y > MARGIN_Y) newPage();
      ctx.drawImage(image, MARGIN_X, y, w, h);
      y += h;
    }
    return pages;
  }

  async function grayDeflate(canvas) {
    const rgba = canvas.getContext('2d').getImageData(0, 0, PAGE_W, PAGE_H).data;
    const gray = new Uint8Array(PAGE_W * PAGE_H);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
    }
    const stream = new Blob([gray]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function build(score, systems) {
    const images = [];
    for (const page of await drawPages(score, systems)) images.push(await grayDeflate(page));

    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let length = 0;
    const push = (data) => {
      const bytes = typeof data === 'string' ? enc.encode(data) : data;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = (id, dict, stream) => {
      offsets[id] = length;
      push(`${id} 0 obj\n${dict}\n`);
      if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
      push('endobj\n');
    };

    // 1: 목록, 2: 페이지 모음, 이후 페이지마다 3개(페이지, 내용, 그림)
    push('%PDF-1.5\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    images.forEach((data, i) => {
      const id = 3 + i * 3;
      const content = 'q 595.28 0 0 841.89 0 0 cm /Im Do Q';
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Contents ${id + 1} 0 R /Resources << /XObject << /Im ${id + 2} 0 R >> >> >>`);
      object(id + 1, `<< /Length ${content.length} >>`, content);
      object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${PAGE_W} /Height ${PAGE_H} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>`, data);
    });
    const xref = length;
    const count = 3 + images.length * 3;
    push(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  // ───── 저장 폴더 ─────
  const canPickFolder = () => typeof root.showDirectoryPicker === 'function';

  /** 고른 폴더를 기억해 둔다 (IndexedDB). 실패해도 저장 자체는 계속된다 */
  function store(mode, action) {
    return new Promise((resolve) => {
      try {
        const open = indexedDB.open('createscore', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('handles');
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('handles', mode);
            const request = action(tx.objectStore('handles'));
            tx.oncomplete = () => { db.close(); resolve(request.result ?? null); };
            tx.onabort = () => { db.close(); resolve(null); };
          } catch (e) { db.close(); resolve(null); }
        };
      } catch (e) { resolve(null); }
    });
  }

  let folder = null;
  const ready = store('readonly', (s) => s.get('scores')).then((handle) => { folder = folder || handle; });

  /** 버튼 클릭 직후에 불러야 한다. 저장할 폴더를 돌려주고, 사용자가 취소하면 null */
  async function getFolder(onFirstTime) {
    await ready;
    if (folder) {
      const options = { mode: 'readwrite' };
      if ((await folder.queryPermission(options)) === 'granted') return folder;
      if ((await folder.requestPermission(options)) === 'granted') return folder;
      return null;
    }
    onFirstTime();
    try {
      let picked = await root.showDirectoryPicker({ id: 'createscore-scores', mode: 'readwrite' });
      // createscore 폴더를 골라도 그 안의 scores 폴더에 저장한다
      if (picked.name !== 'scores') picked = await picked.getDirectoryHandle('scores', { create: true });
      folder = picked;
      await store('readwrite', (s) => s.put(picked, 'scores'));
      return folder;
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
  }

  async function forgetFolder() {
    folder = null;
    await store('readwrite', (s) => s.delete('scores'));
  }

  const fileName = (title) => {
    let name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/[. ]+$/, '') || '악보';
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name += '_';
    return name;
  };

  async function exists(dir, name) {
    try { await dir.getFileHandle(name); return true; } catch (e) {
      if (e.name === 'NotFoundError') return false;
      throw e;
    }
  }

  async function put(dir, name, blob) {
    const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await stream.write(blob);
    await stream.close();
  }

  /**
   * base+ext로 저장한다. isMine(name)이 참인 파일(같은 곡)은 조용히 업데이트하고,
   * 다른 곡의 파일과 이름이 겹치면 덮어쓸지 묻는다. 저장한 파일 이름을 돌려준다.
   */
  async function write(dir, base, ext, blob, isMine) {
    const nameAt = (n) => (n === 1 ? base + ext : `${base} (${n})${ext}`);
    let name = null;
    let free = 1;
    for (; await exists(dir, nameAt(free)); free++) {
      if (await isMine(nameAt(free))) { name = nameAt(free); break; }
    }
    if (!name) {
      name = nameAt(free);
      if (free > 1 && confirm(`"${base + ext}" 파일은 다른 곡이 쓰고 있습니다. 덮어쓸까요?\n(취소하면 번호를 붙여 새로 저장합니다)`)) name = base + ext;
    }
    await put(dir, name, blob);
    return name;
  }

  root.ScorePdf = { build, canPickFolder, getFolder, forgetFolder, fileName, write, put };
})(this);
