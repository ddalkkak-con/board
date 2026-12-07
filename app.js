/* 문학 사진대지 보드판 — 휴대폰 웹앱
   보드판 정보 → 기본 카메라로 촬영 → 보드판 합성(보이기/숨기기) → 앱 + 갤러리 저장 → 구글 드라이브 업로드
   보드판 정보는 사진 파일 안(EXIF)과 파일 이름에 함께 남아 PC '문학 사진대지 생성기'가 읽는다. */
{
'use strict';
const APP = { name: '문학 사진대지 보드판', version: '1.0.0', kind: 'sajin-board-template' };
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pad = (n, w = 2) => String(n).padStart(w, '0');
const fmtDate = (d) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
const isoLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DATE_WORDS = ['일자', '날짜', '촬영일', '검측일', '일시'];
const SPECIAL = { group: '@묶음', stage: '@단계' };

// ------------------------------------------------------------ 저장소
const LS = {
  get(k, d) { try { const v = localStorage.getItem('mb.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('mb.' + k, JSON.stringify(v)); } catch (e) { /* 저장 공간 부족 등 */ } },
};
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('munhak-board', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('photos', mode);
      const out = fn(t.objectStore('photos'));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  },
  put(rec) { return this.tx('readwrite', (s) => s.put(rec)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); },
  async all() {
    const db = await this.open();
    return new Promise((res, rej) => {
      const r = db.transaction('photos').objectStore('photos').getAll();
      r.onsuccess = () => res(r.result.sort((a, b) => a.created - b.created));
      r.onerror = () => rej(r.error);
    });
  },
};
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ------------------------------------------------------------ 양식
const F = (name, extra = {}) => ({ name, value: '', options: [], ...extra });
function defaultTemplates() {
  const base = { kind: APP.kind, version: 2, style: 'white', position: 'bl', burn: true, size: 'm', stages: [] };
  return [
    { ...base, name: '일반', fields: [F('공사명', { keep: true }), F('공종'), F('위치'), F('내용'), F('일자', { auto: 'date' })],
      naming: { folder: ['공사명'], file: ['일자', '공종', '위치', '내용'], sep: '_' } },
    { ...base, name: '검측', fields: [F('공사명', { keep: true }), F('검측번호'), F('공종'), F('위치'), F('내용'), F('일자', { auto: 'date' })],
      naming: { folder: ['공사명'], file: ['일자', '검측번호', '공종', '위치'], sep: '_' } },
    { ...base, name: '조치 전·후', stages: ['조치 전', '조치 후'],
      fields: [F('공사명', { keep: true }), F('위치'), F('내용'), F('일자', { auto: 'date' })],
      naming: { folder: ['공사명'], file: ['일자', '위치', SPECIAL.group, SPECIAL.stage], sep: '_' } },
    { ...base, name: '회의·행사', burn: false, fields: [F('공사명', { keep: true }), F('장소', { options: ['회의실', '현장사무실'] }), F('내용'), F('일자', { auto: 'date' })],
      naming: { folder: ['공사명'], file: ['일자', '내용'], sep: '_' } },
  ];
}
const T = {
  list: [],
  load() {
    this.list = LS.get('templates', null) || defaultTemplates();
    this.list = this.list.filter((t) => t && t.name && Array.isArray(t.fields)).map(normTemplate);
    if (!this.list.length) this.list = defaultTemplates();
  },
  save() { LS.set('templates', this.list); },
  get cur() { return this.list.find((t) => t.name === S.tpl) || this.list[0]; },
  byName(n) { return this.list.find((t) => t.name === n); },
};
function normTemplate(t) {
  t = JSON.parse(JSON.stringify(t));
  t.kind = APP.kind; t.version = 2;
  t.fields = (t.fields || []).filter((f) => f && String(f.name || '').trim()).map((f) => ({
    name: String(f.name).trim(), value: f.value || '', options: Array.isArray(f.options) ? f.options : [],
    keep: !!f.keep, ...(f.auto === 'date' || DATE_WORDS.includes(String(f.name).trim()) ? { auto: 'date' } : {}),
  }));
  t.stages = (t.stages || []).map(String).filter((s) => s.trim());
  if (t.stages.length === 1) t.stages = [];
  t.style = ['white', 'chalk', 'glass'].includes(t.style) ? t.style : 'white';
  t.position = ['tl', 'tr', 'bl', 'br'].includes(t.position) ? t.position : 'bl';
  t.size = ['s', 'm', 'l'].includes(t.size) ? t.size : 'm';
  t.burn = t.burn !== false;
  const names = t.fields.map((f) => f.name);
  const valid = (x) => names.includes(x) || (t.stages.length && (x === SPECIAL.group || x === SPECIAL.stage));
  const n = t.naming || {};
  t.naming = { folder: (n.folder || []).filter(valid), file: (n.file || []).filter(valid), sep: '_' };
  if (!t.naming.folder.length && !t.naming.file.length) {
    t.naming.folder = names.includes('공사명') ? ['공사명'] : [];
    t.naming.file = names.filter((x) => x !== '공사명');
    if (t.stages.length) t.naming.file.push(SPECIAL.group, SPECIAL.stage);
  }
  return t;
}

// ------------------------------------------------------------ 상태
const S = {
  tpl: LS.get('tpl', '일반'),
  values: LS.get('values', {}),            // {양식이름: {칸: 내용}}
  autoDate: LS.get('autoDate', {}),        // {양식이름: {칸: true/false}} 날짜 칸 자동 여부
  stage: 0, group: LS.get('group', ''),
  recentGroups: LS.get('recentGroups', []),
  settings: Object.assign({ clientId: '', root: '문학 사진대지 보드판', backup: true, quality: '2000' }, LS.get('settings', {})),
  compose: null, gallery: [], history: [], photos: [],
};
const saveState = () => { LS.set('tpl', S.tpl); LS.set('values', S.values); LS.set('autoDate', S.autoDate); LS.set('group', S.group); LS.set('settings', S.settings); };
const vals = (tpl) => (S.values[tpl.name] = S.values[tpl.name] || {});
// '계속 유지' 칸(공사명 등)은 양식을 바꿔도 같은 내용을 쓴다
const shared = () => (S.values._shared = S.values._shared || {});
function getVal(tpl, f) {
  const v = vals(tpl)[f.name];
  if (v !== undefined && v !== '') return v;
  if (f.keep && shared()[f.name]) return shared()[f.name];
  return f.value || '';
}
function setVal(tpl, f, val) {
  vals(tpl)[f.name] = val;
  if (f.keep) shared()[f.name] = val;
  saveState();
}
const isAuto = (tpl, f) => f.auto === 'date' && (S.autoDate[tpl.name] || {})[f.name] !== false;

function resolveFields(tpl, date, base) {
  const v = base || vals(tpl);
  const out = {};
  tpl.fields.forEach((f) => {
    if (f.auto === 'date' && (base ? !v[f.name] : isAuto(tpl, f))) out[f.name] = fmtDate(date);
    else out[f.name] = (base ? (v[f.name] ?? '') : getVal(tpl, f)).toString();
  });
  return out;
}

// ------------------------------------------------------------ 화면 이동
const TITLES = { home: '문학 사진대지 보드판', board: '보드판 정보', templates: '양식 관리', edit: '양식 편집',
  compose: '보드판 붙이기', gallery: '갤러리에서 불러오기', upload: '업로드', settings: '설정' };
function go(name, push = true) {
  const cur = $$('.screen').find((s) => !s.hidden);
  if (push && cur && cur.id !== 's-' + name) S.history.push(cur.id.slice(2));
  $$('.screen').forEach((s) => { s.hidden = s.id !== 's-' + name; });
  $('#topTitle').textContent = TITLES[name] || APP.name;
  $('#btnBack').hidden = name === 'home';
  $('#btnSettings').hidden = name === 'settings';
  window.scrollTo(0, 0);
  ({ home: renderHome, board: renderBoard, templates: renderTemplates, gallery: renderGallery, upload: renderUpload, settings: renderSettings }[name] || (() => {}))();
  renderTopSub();
}
function back() {
  const prev = S.history.pop() || 'home';
  if ($('#s-compose').hidden === false) S.compose = null;
  go(prev, false);
}
function renderTopSub() {
  const t = T.cur;
  const fs = t.fields.find((f) => f.name === '공사명');
  const site = (fs ? getVal(t, fs) : '').trim();
  $('#topSub').textContent = `${t.name} 양식` + (site ? ` · ${site}` : '');
}

// ------------------------------------------------------------ 알림 창
function modal(title, html, buttons) {
  return new Promise((res) => {
    $('#mTitle').textContent = title;
    $('#mBody').innerHTML = html;
    const act = $('#mActions');
    act.innerHTML = '';
    (buttons || [{ label: '확인', value: true, primary: true }]).forEach((b) => {
      const el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      el.onclick = async () => {
        if (b.onClick) { const keep = await b.onClick(); if (keep === 'keep') return; }
        $('#modal').hidden = true; res(b.value);
      };
      act.appendChild(el);
    });
    $('#modal').hidden = false;
  });
}
const confirmBox = (title, msg, ok = '확인', danger = false) =>
  modal(title, `<p>${esc(msg).replace(/\n/g, '<br>')}</p>`, [{ label: '취소', value: false }, { label: ok, value: true, primary: !danger, danger }]);
let toastTimer;
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ------------------------------------------------------------ 보드판 그리기
const FONT = 'Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
const SIZE_RATIO = { s: 0.30, m: 0.40, l: 0.52 };

function fitText(ctx, text, maxW, size, weight) {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (ctx.measureText(text).width > maxW && s > size * 0.62) { s -= size * 0.04; ctx.font = `${weight} ${s}px ${FONT}`; }
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function boardRows(tpl, fields, stageLabel) {
  const rows = tpl.fields.map((f) => [f.name, fields[f.name] || '']);
  if (tpl.stages.length && stageLabel) rows.push(['구분', stageLabel]);
  return rows;
}

// opts: {style, position, size}
function drawBoard(ctx, W, H, tpl, rows, opts) {
  const bw = Math.round(Math.min(W, H * 1.3) * SIZE_RATIO[opts.size || 'm'] * (W > H ? 0.9 : 1.25));
  const u = bw / 430;                         // 기준 디자인 폭 430
  const lh = 44 * u, labW = 104 * u, fs = 19 * u, padX = 14 * u;
  const head = opts.style === 'white' ? 0 : 48 * u;
  const bh = head + lh * rows.length + (opts.style === 'white' ? 0 : 8 * u);
  const m = Math.round(Math.min(W, H) * 0.025);
  const x = opts.position.includes('r') ? W - bw - m : m;
  const y = opts.position.includes('t') ? m : H - bh - m;
  ctx.save();
  ctx.textBaseline = 'middle';
  if (opts.style === 'white') {
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, bw, bh);
    rows.forEach(([k, v], i) => {
      const ry = y + i * lh;
      ctx.fillStyle = '#E8EEF8'; ctx.fillRect(x, ry, labW, lh);
      ctx.fillStyle = '#111'; ctx.textAlign = 'center';
      ctx.fillText(fitText(ctx, k, labW - 10 * u, fs, 700), x + labW / 2, ry + lh / 2);
      ctx.textAlign = 'left';
      ctx.fillText(fitText(ctx, v, bw - labW - padX * 2, fs, 500), x + labW + padX, ry + lh / 2);
    });
    ctx.strokeStyle = '#111'; ctx.lineWidth = Math.max(1, 1.6 * u);
    ctx.strokeRect(x, y, bw, bh);
    ctx.lineWidth = Math.max(1, 1 * u);
    for (let i = 1; i < rows.length; i++) { ctx.beginPath(); ctx.moveTo(x, y + i * lh); ctx.lineTo(x + bw, y + i * lh); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(x + labW, y); ctx.lineTo(x + labW, y + bh); ctx.stroke();
  } else if (opts.style === 'chalk') {
    ctx.fillStyle = '#26543A'; ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = '#96703C'; ctx.lineWidth = 7 * u; ctx.strokeRect(x + 3.5 * u, y + 3.5 * u, bw - 7 * u, bh - 7 * u);
    ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, tpl.name.split('').join(' '), bw - 30 * u, 21 * u, 700), x + bw / 2, y + head / 2 + 3 * u);
    ctx.strokeStyle = 'rgba(230,240,230,.75)'; ctx.lineWidth = Math.max(1, u);
    rows.forEach(([k, v], i) => {
      const ry = y + head + i * lh;
      ctx.beginPath(); ctx.moveTo(x + 12 * u, ry); ctx.lineTo(x + bw - 12 * u, ry); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillStyle = '#FFEC96';
      ctx.fillText(fitText(ctx, k, labW - 26 * u, fs, 700), x + 22 * u, ry + lh / 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(fitText(ctx, v, bw - labW - padX * 2, fs, 500), x + labW + padX, ry + lh / 2);
    });
    ctx.beginPath(); ctx.moveTo(x + labW, y + head); ctx.lineTo(x + labW, y + bh - 12 * u); ctx.stroke();
  } else {
    const r = 14 * u;
    ctx.fillStyle = 'rgba(20,26,38,.72)';
    roundRect(ctx, x, y, bw, bh, r); ctx.fill();
    ctx.save(); roundRect(ctx, x, y, bw, bh, r); ctx.clip();
    ctx.fillStyle = 'rgba(47,111,237,.95)'; ctx.fillRect(x, y, bw, 40 * u); ctx.restore();
    ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, tpl.name, bw - 30 * u, 18 * u, 700), x + 18 * u, y + 20 * u);
    rows.forEach(([k, v], i) => {
      const ry = y + head + i * lh;
      ctx.fillStyle = '#AABEE1';
      ctx.fillText(fitText(ctx, k, labW - 28 * u, 16 * u, 500), x + 20 * u, ry + lh / 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(fitText(ctx, v, bw - labW - padX * 2, fs, 600), x + labW + padX - 6 * u, ry + lh / 2);
    });
  }
  ctx.restore();
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ------------------------------------------------------------ 사진 불러오기·만들기
async function loadBitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* 아래 방법으로 */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
const MAX_SIDE = 4032;
function renderTo(canvas, bmp, maxSide, board) {
  const w0 = bmp.width, h0 = bmp.height;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  canvas.width = Math.round(w0 * k); canvas.height = Math.round(h0 * k);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (board) drawBoard(ctx, canvas.width, canvas.height, board.tpl, board.rows, board.opts);
  return canvas;
}
const toBlob = (canvas, q = 0.9) => new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', q));

function cleanPart(s) {
  return String(s ?? '').replace(/[\\/:*?"<>|\r\n\t]/g, '-').replace(/_/g, '-').replace(/\s+/g, ' ').trim().slice(0, 30);
}
function buildNames(tpl, fields, group, stageLabel) {
  const val = (k) => (k === SPECIAL.group ? group : k === SPECIAL.stage ? stageLabel : fields[k]);
  const folder = tpl.naming.folder.map((k) => cleanPart(val(k)) || '미지정');
  const stem = tpl.naming.file.map((k) => cleanPart(val(k))).filter(Boolean).join('_').slice(0, 110) || 'IMG';
  return { folder, stem };
}
function nextSeq(folder, stem) {
  const key = folder.join('/') + '|' + stem;
  const map = LS.get('seq', {});
  map[key] = (map[key] || 0) + 1;
  LS.set('seq', map);
  return `${stem}_${pad(map[key], 3)}.jpg`;
}

// 저장: 보드판 정보 + 사진 → 앱 저장소
async function saveRecord(bmp, tpl, fields, opts, date) {
  const stageLabel = tpl.stages.length ? tpl.stages[opts.stage] || tpl.stages[0] : '';
  const group = tpl.stages.length ? (opts.group || '').trim() : '';
  const rows = boardRows(tpl, fields, stageLabel);
  const cv = document.createElement('canvas');
  renderTo(cv, bmp, MAX_SIDE, opts.burn ? { tpl, rows, opts } : null);
  const blob = await toBlob(cv, 0.9);
  const th = document.createElement('canvas');
  renderTo(th, cv, 220, null);
  const thumb = th.toDataURL('image/jpeg', 0.7);
  const names = buildNames(tpl, fields, group, stageLabel);
  const board = {
    board_version: 2, app: APP.name, template: tpl.name, taken_at: isoLocal(date),
    board_burned: !!opts.burn, board_style: opts.style, fields,
    ...(tpl.stages.length ? { pair: { group, side: stageLabel, stage: tpl.stages.indexOf(stageLabel), stages: tpl.stages } } : {}),
  };
  const rec = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), created: Date.now(),
    taken: date.getTime(), template: tpl.name, board, folder: names.folder, fileName: nextSeq(names.folder, names.stem),
    blob, thumb, w: cv.width, h: cv.height, uploaded: false, backedUp: false,
  };
  await DB.put(rec);
  if (group) {
    S.recentGroups = [group, ...S.recentGroups.filter((g) => g !== group)].slice(0, 12);
    LS.set('recentGroups', S.recentGroups);
  }
  return rec;
}

// 내보낼 JPEG: (줄인) 사진 + EXIF 보드판 정보
async function finalFile(rec, maxSide) {
  let blob = rec.blob;
  if (maxSide && Math.max(rec.w, rec.h) > maxSide) {
    const bmp = await loadBitmap(rec.blob);
    blob = await toBlob(renderTo(document.createElement('canvas'), bmp, maxSide, null), 0.88);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const out = BoardExif.writeBoard(bytes, rec.board, new Date(rec.taken));
  return new File([out], rec.fileName, { type: 'image/jpeg', lastModified: rec.taken });
}

// 갤러리 백업
async function backupToGallery(recs) {
  const files = [];
  for (const r of recs) files.push(await finalFile(r, 0));
  if (isIOS && navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); } catch (e) { if (e.name === 'AbortError') return false; throw e; }
  } else {
    files.forEach((f) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
  }
  for (const r of recs) { r.backedUp = true; await DB.put(r); }
  return true;
}

// ------------------------------------------------------------ 메인
async function renderHome() {
  const t = T.cur;
  const site = (t.fields.find((f) => f.name === '공사명') || null);
  const siteV = site ? getVal(t, site) : '';
  const filled = t.fields.filter((f) => f.auto !== 'date' && f.name !== '공사명').map((f) => getVal(t, f)).filter(Boolean);
  $('#homeCurrent').innerHTML = `<span class="cur-tag">${esc(t.name)}</span>
    <div class="cur-main"><b>${esc(siteV || '공사명을 입력하세요')}</b>
    <span>${esc(filled.slice(0, 3).join(' · ') || '[보드판 정보]에서 내용을 입력하세요')}</span></div>`;
  S.photos = await DB.all().catch(() => []);
  const n = S.photos.filter((p) => !p.uploaded).length;
  $('#homeBadge').hidden = !n;
  $('#homeBadge').textContent = n;
  $('#homeUpSub').textContent = n ? `안 올린 사진 ${n}장` : '구글 드라이브로 보내기';
  $('#homeNote').textContent = `v${APP.version} · 사진과 보드판 정보는 이 휴대폰에만 저장되고, 업로드할 때만 드라이브로 갑니다.`;
}

// ------------------------------------------------------------ 보드판 정보
function renderBoard() {
  $('#tplChips').innerHTML = T.list.map((t) => `<button class="chip${t.name === T.cur.name ? ' on' : ''}" data-tpl="${esc(t.name)}">${esc(t.name)}</button>`).join('');
  renderFieldForm($('#fieldForm'), T.cur, 'board');
}
function renderFieldForm(box, tpl, key) {
  const v = vals(tpl);
  box.innerHTML = tpl.fields.map((f, i) => {
    const id = `${key}-f${i}`;
    if (f.auto === 'date') {
      const auto = isAuto(tpl, f);
      return `<div class="f"><label for="${id}">${esc(f.name)}<span class="auto"><input type="checkbox" data-auto="${i}" ${auto ? 'checked' : ''}> 촬영일 자동</span></label>
        <input class="inp" id="${id}" data-fi="${i}" ${auto ? 'disabled' : ''} placeholder="예: 2026.12.07" value="${esc(auto ? '찍은 날짜가 자동으로 들어갑니다' : v[f.name] || '')}"></div>`;
    }
    const long = /내용|비고|조치/.test(f.name);
    const input = long
      ? `<textarea class="inp" id="${id}" data-fi="${i}" rows="2">${esc(getVal(tpl, f))}</textarea>`
      : `<input class="inp" id="${id}" data-fi="${i}" value="${esc(getVal(tpl, f))}">`;
    const opts = f.options.length ? `<div class="opts">${f.options.map((o) => `<button class="chip sm" data-opt="${i}">${esc(o)}</button>`).join('')}</div>` : '';
    return `<div class="f"><label for="${id}">${esc(f.name)}${f.keep ? '<small>계속 유지</small>' : ''}</label>${input}${opts}</div>`;
  }).join('') || '<p class="empty">칸이 없습니다. [칸 편집]에서 추가하세요.</p>';
  box.oninput = (e) => {
    const i = e.target.dataset.fi;
    if (i === undefined) return;
    setVal(tpl, tpl.fields[i], e.target.value); renderTopSub();
    if (key === 'compose') drawPreview();
  };
  box.onclick = (e) => {
    const o = e.target.dataset.opt;
    if (o !== undefined) {
      const f = tpl.fields[o]; setVal(tpl, f, e.target.textContent);
      box.querySelector(`[data-fi="${o}"]`).value = e.target.textContent;
      if (key === 'compose') drawPreview();
    }
  };
  box.onchange = (e) => {
    const a = e.target.dataset.auto;
    if (a === undefined) return;
    const f = tpl.fields[a];
    (S.autoDate[tpl.name] = S.autoDate[tpl.name] || {})[f.name] = e.target.checked;
    if (!e.target.checked && !v[f.name]) v[f.name] = fmtDate(new Date());
    saveState(); renderFieldForm(box, tpl, key);
    if (key === 'compose') drawPreview();
  };
}

// ------------------------------------------------------------ 양식 관리
function renderTemplates() {
  $('#tplList').innerHTML = T.list.map((t, i) => `<li class="${t.name === T.cur.name ? 'on' : ''}">
    <div class="nm" data-pick="${i}"><b>${esc(t.name)}</b><small>${esc(t.fields.map((f) => f.name).join(' · '))}${t.stages.length ? ' · ' + esc(t.stages.join('/')) : ''}</small></div>
    <button class="mini" data-up="${i}" aria-label="위로">↑</button><button class="mini" data-down="${i}" aria-label="아래로">↓</button>
    <button class="mini" data-edit="${i}" aria-label="편집">✎</button></li>`).join('');
}
function uniqueName(base) {
  let n = base, k = 2;
  while (T.byName(n)) n = `${base} ${k++}`;
  return n;
}
function exportTemplate(t) {
  const blob = new Blob([JSON.stringify(normTemplate(t), null, 2)], { type: 'application/json' });
  const file = new File([blob], `${t.name}_보드판양식.json`, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: `${t.name} 보드판 양식` }).catch(() => {});
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
}
async function importTemplateFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || data.kind !== APP.kind || !Array.isArray(data.fields)) throw new Error('보드판 양식 파일이 아닙니다');
    let t = normTemplate(data);
    const exists = T.byName(t.name);
    if (exists) {
      const over = await confirmBox('양식 가져오기', `'${t.name}' 양식이 이미 있습니다.\n덮어쓸까요? (취소하면 새 이름으로 추가)`, '덮어쓰기');
      if (over) T.list[T.list.indexOf(exists)] = t; else { t.name = uniqueName(t.name); T.list.push(t); }
    } else T.list.push(t);
    T.save(); S.tpl = t.name; saveState(); renderTemplates();
    toast(`'${t.name}' 양식을 가져왔습니다`);
  } catch (e) { modal('가져오기 실패', `<p>${esc(e.message)}</p>`); }
}

// ------------------------------------------------------------ 양식 편집
let ED = null;      // 편집 중인 사본
function openEditor(t, isNew) {
  ED = { t: normTemplate(t), orig: isNew ? null : t.name };
  ED.order = [...ED.t.naming.folder, ...ED.t.naming.file];
  ED.role = {};
  ED.t.naming.folder.forEach((k) => { ED.role[k] = 'folder'; });
  ED.t.naming.file.forEach((k) => { ED.role[k] = 'file'; });
  $('#edName').value = ED.t.name;
  $('#btnEdDelete').hidden = isNew;
  go('edit');
  renderEditor();
}
function edTokens() {
  const names = ED.t.fields.map((f) => f.name);
  const all = [...names, ...(ED.t.stages.length ? [SPECIAL.group, SPECIAL.stage] : [])];
  ED.order = [...ED.order.filter((k) => all.includes(k)), ...all.filter((k) => !ED.order.includes(k))];
  all.forEach((k) => { if (!ED.role[k]) ED.role[k] = 'none'; });
  return ED.order;
}
function renderEditor() {
  const t = ED.t;
  $('#edFields').innerHTML = t.fields.map((f, i) => `<div class="ef">
    <div class="ef-top"><input class="inp" data-fname="${i}" value="${esc(f.name)}" placeholder="칸 이름">
      <button class="mini" data-fup="${i}">↑</button><button class="mini" data-fdown="${i}">↓</button><button class="mini" data-fdel="${i}">✕</button></div>
    <div class="ef-opts"><label><input type="checkbox" data-fkeep="${i}" ${f.keep ? 'checked' : ''}>계속 유지</label>
      <label><input type="checkbox" data-fdate="${i}" ${f.auto === 'date' ? 'checked' : ''}>날짜 칸(촬영일 자동)</label></div>
    ${f.auto === 'date' ? '' : `<input class="inp small" data-fopts="${i}" value="${esc(f.options.join(', '))}" placeholder="자주 쓰는 내용 (쉼표로 구분) 예: 철근, 거푸집, 방수">`}
  </div>`).join('');
  const k = t.stages.length;
  $$('#edStageMode button').forEach((b) => b.classList.toggle('on', +b.dataset.v === (k === 0 ? 0 : k === 2 ? 2 : 3)));
  $('#edStages').innerHTML = k ? t.stages.map((s, i) => `<input class="inp" data-stage="${i}" value="${esc(s)}">`).join('')
    + (k >= 3 ? '<button class="mini" id="edAddMid" title="중 칸 추가">＋</button><button class="mini" id="edDelMid" title="중 칸 삭제">－</button>' : '') : '';
  $('#edStyle').innerHTML = ['white', 'chalk', 'glass'].map((s) => `<button data-style="${s}" class="${t.style === s ? 'on' : ''}"><canvas width="210" height="120" data-sc="${s}"></canvas>${{ white: '흰 표', chalk: '칠판', glass: '반투명' }[s]}</button>`).join('');
  $$('#edStyle canvas').forEach((c) => {
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 120); g.addColorStop(0, '#9aa3ad'); g.addColorStop(1, '#c4b49a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 210, 120);
    drawBoard(ctx, 210, 120, t, boardRows(t, resolveFields(t, new Date(), sampleValues(t)), t.stages[0]).slice(0, 4), { style: c.dataset.sc, position: 'bl', size: 'l' });
  });
  $$('#edPos button').forEach((b) => b.classList.toggle('on', b.dataset.v === t.position));
  $('#edBurn').checked = t.burn;
  const toks = edTokens();
  $('#edNaming').innerHTML = toks.map((tk, i) => `<div class="nm-row"><b>${esc(tk === SPECIAL.group ? '묶음 이름' : tk === SPECIAL.stage ? '구분(전·중·후)' : tk)}</b>
    <div class="seg" data-tok="${esc(tk)}">${['folder', 'file', 'none'].map((r) => `<button data-role="${r}" class="${ED.role[tk] === r ? 'on' : ''}">${{ folder: '폴더', file: '파일', none: '안 씀' }[r]}</button>`).join('')}</div>
    <button class="mini" data-nup="${i}">↑</button><button class="mini" data-ndown="${i}">↓</button></div>`).join('');
  renderNamePreview();
}
function sampleValues(t) {
  const s = { 공사명: '○○ 아파트 신축공사', 공종: '철근콘크리트', 위치: '101동 5층', 내용: '배근 간격 확인', 검측번호: '검-026', 장소: '회의실' };
  const o = {};
  t.fields.forEach((f) => { o[f.name] = f.auto === 'date' ? '' : (s[f.name] || f.options[0] || f.name); });
  return o;
}
function syncNaming() {
  const toks = edTokens();
  ED.t.naming.folder = toks.filter((k) => ED.role[k] === 'folder');
  ED.t.naming.file = toks.filter((k) => ED.role[k] === 'file');
}
function renderNamePreview() {
  syncNaming();
  const t = ED.t;
  const f = resolveFields(t, new Date(), sampleValues(t));
  const n = buildNames(t, f, '균열-01', t.stages[0] || '');
  $('#edNamePreview').innerHTML = `예시) <b>${esc([APP_ROOT(), ...n.folder].join(' / '))} /</b><br>${esc(n.stem)}_001.jpg`;
}
const APP_ROOT = () => S.settings.root || '문학 사진대지 보드판';

function bindEditor() {
  const ef = $('#edFields');
  ef.oninput = (e) => {
    const d = e.target.dataset;
    if (d.fname !== undefined) {
      const old = ED.t.fields[d.fname].name, nw = e.target.value;
      ED.t.fields[d.fname].name = nw;
      ED.order = ED.order.map((k) => (k === old ? nw : k));
      ED.role[nw] = ED.role[old]; renderNamePreview();
    } else if (d.fopts !== undefined) ED.t.fields[d.fopts].options = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
  };
  ef.onchange = (e) => {
    const d = e.target.dataset;
    if (d.fkeep !== undefined) ED.t.fields[d.fkeep].keep = e.target.checked;
    if (d.fdate !== undefined) { if (e.target.checked) ED.t.fields[d.fdate].auto = 'date'; else delete ED.t.fields[d.fdate].auto; renderEditor(); }
  };
  ef.onclick = (e) => {
    const d = e.target.dataset, fs = ED.t.fields;
    const mv = (i, j) => { if (j < 0 || j >= fs.length) return; [fs[i], fs[j]] = [fs[j], fs[i]]; renderEditor(); };
    if (d.fup !== undefined) mv(+d.fup, +d.fup - 1);
    if (d.fdown !== undefined) mv(+d.fdown, +d.fdown + 1);
    if (d.fdel !== undefined) { fs.splice(+d.fdel, 1); renderEditor(); }
  };
  $('#btnAddField').onclick = () => {
    const name = uniqueField('새 칸');
    ED.t.fields.push(F(name)); ED.role[name] = 'file'; renderEditor();
    const inputs = $$('#edFields [data-fname]'); const last = inputs[inputs.length - 1];
    if (last) { last.focus(); last.select(); }
  };
  $('#edStageMode').onclick = (e) => {
    const v = e.target.dataset.v; if (v === undefined) return;
    const s = ED.t.stages;
    if (v === '0') ED.t.stages = [];
    else if (v === '2') ED.t.stages = [s[0] || '조치 전', s[s.length - 1] && s.length > 1 ? s[s.length - 1] : '조치 후'];
    else ED.t.stages = s.length >= 3 ? s : [s[0] || '조치 전', '조치 중', (s.length > 1 && s[s.length - 1]) || '조치 후'];
    if (ED.t.stages.length) { ED.role[SPECIAL.group] = ED.role[SPECIAL.group] || 'file'; ED.role[SPECIAL.stage] = ED.role[SPECIAL.stage] || 'file'; }
    renderEditor();
  };
  $('#edStages').oninput = (e) => { const i = e.target.dataset.stage; if (i !== undefined) ED.t.stages[i] = e.target.value; };
  $('#edStages').onclick = (e) => {
    const s = ED.t.stages;
    if (e.target.id === 'edAddMid') { s.splice(s.length - 1, 0, `조치 중${s.length - 1}`); renderEditor(); }
    if (e.target.id === 'edDelMid' && s.length > 3) { s.splice(s.length - 2, 1); renderEditor(); }
  };
  $('#edStyle').onclick = (e) => { const b = e.target.closest('[data-style]'); if (b) { ED.t.style = b.dataset.style; renderEditor(); } };
  $('#edPos').onclick = (e) => { const v = e.target.dataset.v; if (v) { ED.t.position = v; renderEditor(); } };
  $('#edBurn').onchange = (e) => { ED.t.burn = e.target.checked; };
  $('#edNaming').onclick = (e) => {
    const d = e.target.dataset;
    if (d.role) { ED.role[e.target.parentElement.dataset.tok] = d.role; renderEditor(); return; }
    const o = ED.order;
    const mv = (i, j) => { if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; renderEditor(); };
    if (d.nup !== undefined) mv(+d.nup, +d.nup - 1);
    if (d.ndown !== undefined) mv(+d.ndown, +d.ndown + 1);
  };
  $('#btnEdCancel').onclick = back;
  $('#btnEdSave').onclick = async () => {
    const name = $('#edName').value.trim();
    if (!name) return toast('양식 이름을 입력하세요');
    const names = ED.t.fields.map((f) => f.name.trim());
    if (names.some((n) => !n)) return toast('이름이 빈 칸이 있습니다');
    if (new Set(names).size !== names.length) return toast('같은 이름의 칸이 있습니다');
    if (ED.t.stages.some((s) => !s.trim())) return toast('전·중·후 칸 이름을 입력하세요');
    if (T.byName(name) && name !== ED.orig) return toast('같은 이름의 양식이 있습니다');
    syncNaming();
    const t = normTemplate({ ...ED.t, name });
    if (ED.orig) {
      const i = T.list.findIndex((x) => x.name === ED.orig);
      T.list[i] = t;
      if (ED.orig !== name) { S.values[name] = S.values[ED.orig]; S.autoDate[name] = S.autoDate[ED.orig]; }
    } else T.list.push(t);
    T.save(); S.tpl = name; saveState(); toast('양식을 저장했습니다'); back();
  };
  $('#btnEdDelete').onclick = async () => {
    if (T.list.length <= 1) return toast('양식이 하나는 있어야 합니다');
    if (!(await confirmBox('양식 삭제', `'${ED.orig}' 양식을 삭제할까요?`, '삭제', true))) return;
    T.list = T.list.filter((x) => x.name !== ED.orig); T.save();
    if (S.tpl === ED.orig) S.tpl = T.list[0].name;
    saveState(); S.history.pop(); go('templates', false);
  };
}
function uniqueField(base) { let n = base, k = 2; while (ED.t.fields.some((f) => f.name === n)) n = `${base}${k++}`; return n; }

// ------------------------------------------------------------ 촬영 → 보드판 붙이기
function shoot() { $('#camInput').value = ''; $('#camInput').click(); }
async function onCamera(file) {
  if (!file) return;
  const tpl = T.cur;
  S.compose = { tpl, bmp: null, prev: null, date: new Date(), opts: { burn: tpl.burn, position: tpl.position, size: tpl.size, style: tpl.style, stage: S.stage, group: S.group } };
  go('compose');
  $('#cvBusy').hidden = false;
  try {
    const bmp = await loadBitmap(file);
    S.compose.bmp = bmp;
    const ex = BoardExif.readExif(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()));
    if (ex.date && Date.now() - ex.date.getTime() < 36e5 * 24 * 365 * 5) S.compose.date = ex.date;
    S.compose.prev = renderTo(document.createElement('canvas'), bmp, 1400, null);
    renderCompose();
  } catch (e) {
    modal('사진을 열 수 없습니다', `<p>${esc(e.message || e)}</p>`); back();
  } finally { $('#cvBusy').hidden = true; }
}
function renderCompose() {
  const c = S.compose; if (!c) return;
  const o = c.opts, tpl = c.tpl;
  const setSeg = (sel, v) => $$(sel + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  setSeg('#cmpBurn', o.burn ? 1 : 0); setSeg('#cmpPos', o.position); setSeg('#cmpSize', o.size); setSeg('#cmpStyle', o.style);
  $('#cmpBurnHint').textContent = o.burn ? '사진에 보드판이 붙어서 저장됩니다.' : '사진은 깨끗하게 저장되고, 보드판 정보는 사진 안과 파일 이름에 남습니다.';
  ['#cmpPos', '#cmpSize', '#cmpStyle'].forEach((s) => { $(s).closest('.cmp-row').style.opacity = o.burn ? 1 : 0.45; });
  $('#cmpStageCard').hidden = !tpl.stages.length;
  if (tpl.stages.length) {
    if (o.stage >= tpl.stages.length) o.stage = 0;
    $('#cmpStage').innerHTML = tpl.stages.map((s, i) => `<button data-v="${i}" class="${i === o.stage ? 'on' : ''}">${esc(s)}</button>`).join('');
    $('#cmpGroup').value = o.group || '';
    $('#groupList').innerHTML = S.recentGroups.map((g) => `<option value="${esc(g)}">`).join('');
  }
  renderFieldForm($('#cmpFields'), tpl, 'compose');
  drawPreview();
}
function drawPreview() {
  const c = S.compose; if (!c || !c.prev) return;
  const tpl = c.tpl, o = c.opts;
  const fields = resolveFields(tpl, c.date);
  const stageLabel = tpl.stages[o.stage] || '';
  const cv = $('#cv');
  renderTo(cv, c.prev, 1400, o.burn ? { tpl, rows: boardRows(tpl, fields, stageLabel), opts: o } : null);
  const n = buildNames(tpl, fields, o.group || '', stageLabel);
  $('#cmpName').innerHTML = `저장 이름: <b>${esc(n.stem)}_###.jpg</b><br>드라이브 폴더: ${esc([APP_ROOT(), ...n.folder].join(' / '))}`;
}
function bindCompose() {
  const seg = (sel, fn) => { $(sel).onclick = (e) => { const v = e.target.dataset.v; if (v !== undefined && S.compose) { fn(v); renderCompose(); } }; };
  seg('#cmpBurn', (v) => { S.compose.opts.burn = v === '1'; });
  seg('#cmpPos', (v) => { S.compose.opts.position = v; });
  seg('#cmpSize', (v) => { S.compose.opts.size = v; });
  seg('#cmpStyle', (v) => { S.compose.opts.style = v; });
  seg('#cmpStage', (v) => { S.compose.opts.stage = +v; S.stage = +v; });
  $('#cmpGroup').oninput = (e) => { if (S.compose) { S.compose.opts.group = e.target.value; S.group = e.target.value; saveState(); drawPreview(); } };
  $('#btnRetake').onclick = () => shoot();
  $('#btnSave').onclick = async () => {
    const c = S.compose; if (!c || !c.bmp) return;
    if (c.tpl.stages.length && !(c.opts.group || '').trim()) {
      const ok = await confirmBox('묶음 이름', '묶음 이름이 비어 있습니다.\n전·중·후 사진을 PC에서 짝지으려면 같은 묶음 이름이 필요해요.\n그대로 저장할까요?', '그대로 저장');
      if (!ok) return;
    }
    $('#btnSave').disabled = true;
    try {
      const fields = resolveFields(c.tpl, c.date);
      const rec = await saveRecord(c.bmp, c.tpl, fields, c.opts, c.date);
      if (c.tpl.stages.length && c.opts.stage < c.tpl.stages.length - 1) { c.opts.stage += 1; S.stage = c.opts.stage; }
      else if (c.tpl.stages.length) { S.stage = 0; }
      await afterSave(rec);
    } catch (e) {
      modal('저장 실패', `<p>${esc(e.message || e)}</p><p>휴대폰 저장 공간을 확인하세요.</p>`);
    } finally { $('#btnSave').disabled = false; }
  };
}
async function afterSave(rec) {
  const next = [{ label: '메인으로', value: 'home' }, { label: '다음 사진 찍기', value: 'next', primary: true }];
  let html = `<p><b>${esc(rec.fileName)}</b><br>앱에 저장했습니다.</p>`;
  if (S.settings.backup && !isIOS) {
    backupToGallery([rec]).catch(() => {});
    html += '<p>갤러리(다운로드 폴더)에도 백업했습니다.</p>';
  }
  if (S.settings.backup && isIOS) {
    html += '<p>아이폰은 아래 버튼을 눌러 공유 화면에서 <b>[이미지 저장]</b>을 고르면 사진첩에 백업됩니다.</p>';
    next.unshift({ label: '사진첩에 백업', onClick: async () => {
      try { if (await backupToGallery([rec])) toast('사진첩 백업 완료'); } catch (e) { toast('백업하지 못했습니다'); }
      return 'keep';
    } });
  }
  const r = await modal('저장 완료', html, next);
  S.compose = null;
  if (r === 'next') { S.history = ['home']; shoot(); } else { S.history = []; go('home', false); }
}

// ------------------------------------------------------------ 갤러리에서 불러오기
function renderGallery() {
  const g = S.gallery;
  $('#galBox').hidden = !g.length;
  if (!g.length) return;
  const tpl = T.cur;
  S.galOpts = S.galOpts || { mode: 'now', burn: tpl.burn, stage: S.stage };
  const o = S.galOpts;
  $('#galTitle').textContent = `고른 사진 ${g.length}장 · ${tpl.name} 양식`;
  $$('#galMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === o.mode));
  $$('#galBurn button').forEach((b) => b.classList.toggle('on', b.dataset.v === (o.burn ? '1' : '0')));
  $('#galThumbs').innerHTML = g.map((x) => `<div class="thumb"><img src="${x.url}" alt=""><em class="${x.board ? 'ok' : ''}">${x.board ? '정보 있음' : esc(fmtDate(x.date))}</em></div>`).join('');
  $('#galStageBox').hidden = !tpl.stages.length;
  if (tpl.stages.length) {
    $('#galStage').innerHTML = tpl.stages.map((s, i) => `<button data-v="${i}" class="${i === o.stage ? 'on' : ''}">${esc(s)}</button>`).join('');
    $('#galGroup').value = S.group || '';
  }
}
async function onGalleryPick(files) {
  for (const f of files) {
    let ex = { board: null, date: null };
    try { ex = BoardExif.readExif(new Uint8Array(await f.slice(0, 256 * 1024).arrayBuffer())); } catch (e) { /* 정보 없음 */ }
    S.gallery.push({ file: f, url: URL.createObjectURL(f), board: ex.board, date: ex.date || new Date(f.lastModified || Date.now()) });
  }
  renderGallery();
}
async function applyGallery() {
  const g = S.gallery; if (!g.length) return;
  const cur = T.cur, o = S.galOpts;
  const prog = $('#galProg'); prog.hidden = false;
  $('#btnGalApply').disabled = true;
  let done = 0, failed = 0;
  for (const x of g) {
    prog.querySelector('span').textContent = `${done + 1} / ${g.length} 저장 중…`;
    try {
      let tpl = cur, fields, opts = { burn: o.burn, position: cur.position, size: cur.size, style: cur.style, stage: o.stage, group: S.group };
      if (o.mode === 'keep' && x.board) {
        tpl = T.byName(x.board.template) || normTemplate({ name: x.board.template || cur.name, fields: Object.keys(x.board.fields).map((k) => F(k)), stages: (x.board.pair || {}).stages || [] });
        fields = resolveFields(tpl, x.date, x.board.fields);
        const p = x.board.pair || {};
        if (tpl.stages.length) { opts.stage = Math.max(0, tpl.stages.indexOf(p.side)); opts.group = p.group || ''; }
        if (x.board.board_burned) opts.burn = false;      // 이미 그려진 사진에 또 그리지 않음
      } else fields = resolveFields(cur, x.date);
      const bmp = await loadBitmap(x.file);
      await saveRecord(bmp, tpl, fields, opts, x.date);
      if (bmp.close) bmp.close();
    } catch (e) { failed++; }
    done++;
    prog.querySelector('i').style.width = `${(done / g.length) * 100}%`;
  }
  $('#btnGalApply').disabled = false;
  prog.hidden = true;
  g.forEach((x) => URL.revokeObjectURL(x.url));
  S.gallery = [];
  await modal('저장 완료', `<p>${done - failed}장을 보드판 정보와 함께 앱에 저장했습니다.${failed ? `<br>${failed}장은 열 수 없어 건너뛰었습니다.` : ''}</p><p>[업로드]에서 드라이브로 보내세요.</p>`);
  S.history = []; go('home', false);
}

// ------------------------------------------------------------ 업로드
async function renderUpload() {
  S.photos = await DB.all().catch(() => []);
  const showDone = $('#upShowDone').checked;
  const list = S.photos.filter((p) => showDone || !p.uploaded);
  S.upSel = S.upSel || new Set();
  const notUp = S.photos.filter((p) => !p.uploaded);
  if (!S.upInit) { notUp.forEach((p) => S.upSel.add(p.id)); S.upInit = true; }
  $('#upTitle').textContent = showDone ? `전체 사진 ${S.photos.length}장` : `안 올린 사진 ${notUp.length}장`;
  const days = {};
  list.forEach((p) => { (days[dayKey(new Date(p.taken))] = days[dayKey(new Date(p.taken))] || []).push(p); });
  const keys = Object.keys(days).sort().reverse();
  $('#upList').innerHTML = keys.length ? keys.map((d) => `<div class="up-day"><label class="up-day-h"><input type="checkbox" data-day="${d}" ${days[d].every((p) => S.upSel.has(p.id)) ? 'checked' : ''}>${d.replace(/-/g, '.')} · ${days[d].length}장</label>
    ${days[d].map((p) => `<label class="up-item"><input type="checkbox" data-id="${p.id}" ${S.upSel.has(p.id) ? 'checked' : ''}><img src="${p.thumb}" alt="">
      <span class="t"><b>${esc(p.fileName)}</b><br><small>${esc([APP_ROOT(), ...p.folder].join(' / '))} · ${esc(p.template)}${p.board.board_burned ? '' : ' · 보드판 숨김'}</small></span>
      ${p.uploaded ? '<span class="st">올림</span>' : ''}</label>`).join('')}</div>`).join('')
    : '<p class="empty">올릴 사진이 없습니다.<br>사진을 찍거나 갤러리에서 불러오세요.</p>';
  $('#upActions').hidden = !list.length;
  $$('#upQuality button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.settings.quality));
  $('#upQualityHint').textContent = { orig: '찍은 크기 그대로 올립니다 (장당 3~8MB).', 2000: '사진대지에 충분한 화질입니다 (장당 약 1MB).', 1280: '가장 가볍게 올립니다 (장당 약 0.4MB).' }[S.settings.quality];
  $('#upDriveHint').textContent = S.settings.clientId ? `드라이브의 '${APP_ROOT()}' 폴더 아래에 양식 설정대로 정리됩니다.` : '드라이브 바로 올리기는 설정에서 연결 정보를 넣어야 쓸 수 있습니다. 지금은 [공유로 보내기]를 쓰세요.';
  $('#btnDrive').disabled = !S.settings.clientId;
}
const selectedPhotos = () => S.photos.filter((p) => S.upSel.has(p.id));
const qualitySide = () => (S.settings.quality === 'orig' ? 0 : +S.settings.quality);

async function shareUpload() {
  const recs = selectedPhotos(); if (!recs.length) return toast('올릴 사진을 고르세요');
  const prog = $('#upProg'); prog.hidden = false; prog.querySelector('span').textContent = '파일 준비 중…';
  try {
    const files = [];
    for (const r of recs) files.push(await finalFile(r, qualitySide()));
    prog.hidden = true;
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files });
      if (await confirmBox('공유', '드라이브에 저장을 마쳤나요?\n[예]를 누르면 이 사진들을 "올림"으로 표시합니다.', '예')) {
        for (const r of recs) { r.uploaded = true; r.uploadedAt = Date.now(); await DB.put(r); }
      }
    } else {
      files.forEach((f) => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); });
      toast('공유를 지원하지 않아 파일로 내려받았습니다');
    }
  } catch (e) { if (e.name !== 'AbortError') modal('공유 실패', `<p>${esc(e.message || e)}</p>`); } finally { prog.hidden = true; renderUpload(); }
}

// 구글 드라이브 (Google Identity Services + Drive API, 권한: 앱이 만든 파일만)
const Drive = {
  token: null, exp: 0, client: null,
  loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client';
      s.onload = () => res(); s.onerror = () => rej(new Error('구글 로그인 도구를 불러오지 못했습니다 (인터넷 확인)'));
      document.head.appendChild(s);
    });
  },
  async auth() {
    if (this.token && Date.now() < this.exp - 60000) return this.token;
    await this.loadGis();
    return new Promise((res, rej) => {
      this.client = google.accounts.oauth2.initTokenClient({
        client_id: S.settings.clientId, scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (r) => { if (r.error) return rej(new Error(r.error_description || r.error)); this.token = r.access_token; this.exp = Date.now() + r.expires_in * 1000; res(this.token); },
        error_callback: (e) => rej(new Error(e.message || '로그인이 취소되었습니다')),
      });
      this.client.requestAccessToken({ prompt: this.token ? '' : 'consent' });
    });
  },
  async api(url, opt = {}) {
    const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + this.token, ...(opt.headers || {}) } });
    if (!r.ok) throw new Error(`드라이브 오류 ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r.json();
  },
  async folder(name, parent) {
    const cache = LS.get('folders', {});
    const key = (parent || 'root') + '/' + name;
    if (cache[key]) return cache[key];
    const q = `name='${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false and '${parent || 'root'}' in parents`;
    const found = await this.api(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) {
      const made = await this.api('https://www.googleapis.com/drive/v3/files?fields=id', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent || 'root'] }),
      });
      id = made.id;
    }
    cache[key] = id; LS.set('folders', cache);
    return id;
  },
  async path(parts) { let id = 'root'; for (const p of parts) id = await this.folder(p, id === 'root' ? null : id); return id; },
  async upload(blob, name, mime, parent, existingId) {
    const meta = existingId ? { name } : { name, parents: [parent] };
    const b = 'mb' + Math.random().toString(36).slice(2);
    const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`, blob, `\r\n--${b}--`]);
    const url = existingId ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart&fields=id`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
    return this.api(url, { method: existingId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
  },
  async putTemplate(tpl, rootId) {
    const dir = await this.folder('_양식', rootId);
    const name = `${tpl.name}.json`;
    const q = `name='${name.replace(/'/g, "\\'")}' and '${dir}' in parents and trashed=false`;
    const f = await this.api(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)`);
    const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
    await this.upload(blob, name, 'application/json', dir, f.files && f.files[0] && f.files[0].id);
  },
};
async function driveUpload() {
  const recs = selectedPhotos().filter((r) => !r.uploaded || $('#upShowDone').checked);
  if (!recs.length) return toast('올릴 사진을 고르세요');
  const prog = $('#upProg'); prog.hidden = false;
  const bar = prog.querySelector('i'), txt = prog.querySelector('span');
  $('#btnDrive').disabled = true;
  let done = 0;
  try {
    txt.textContent = '구글 로그인 중…';
    await Drive.auth();
    const root = await Drive.path([APP_ROOT()]);
    const used = [...new Set(recs.map((r) => r.template))];
    for (const n of used) { const t = T.byName(n); if (t) await Drive.putTemplate(t, root).catch(() => {}); }   // PC가 양식을 알 수 있게
    for (const r of recs) {
      txt.textContent = `${done + 1} / ${recs.length} 올리는 중…`;
      const dir = await Drive.path([APP_ROOT(), ...r.folder]);
      const file = await finalFile(r, qualitySide());
      await Drive.upload(file, r.fileName, 'image/jpeg', dir);
      r.uploaded = true; r.uploadedAt = Date.now(); await DB.put(r);
      done++; bar.style.width = `${(done / recs.length) * 100}%`;
    }
    toast(`${done}장을 드라이브에 올렸습니다`, 3200);
  } catch (e) {
    if (String(e.message).includes('404')) LS.set('folders', {});     // 지워진 폴더 기억 지우기
    modal('업로드 중단', `<p>${done}장 올린 뒤 멈췄습니다.</p><p>${esc(e.message || e)}</p><p>인터넷이 되는 곳에서 다시 [구글 드라이브에 올리기]를 누르면 남은 사진만 올립니다.</p>`);
  } finally { prog.hidden = true; bar.style.width = '0'; $('#btnDrive').disabled = !S.settings.clientId; S.upSel = new Set(S.photos.filter((p) => !p.uploaded).map((p) => p.id)); renderUpload(); }
}

// ------------------------------------------------------------ 설정
function renderSettings() {
  $('#setClientId').value = S.settings.clientId;
  $('#setRoot').value = APP_ROOT();
  $('#setBackup').checked = S.settings.backup;
  $('#setBackupHint').textContent = isIOS ? '아이폰: 저장할 때 [사진첩에 백업] 버튼이 나옵니다. 공유 화면에서 [이미지 저장]을 고르세요.' : '안드로이드: 저장할 때 갤러리의 "다운로드" 앨범에 자동으로 백업됩니다.';
  $('#setVer').textContent = `버전 ${APP.version}`;
}

// ------------------------------------------------------------ 이벤트 연결
function bind() {
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) go(g.dataset.go);
  });
  $('#btnBack').onclick = back;
  $('#btnSettings').onclick = () => go('settings');
  $('#btnShoot').onclick = shoot;
  $('#btnBoardShoot').onclick = shoot;
  $('#camInput').onchange = (e) => onCamera(e.target.files[0]);
  $('#tplChips').onclick = (e) => { const n = e.target.dataset.tpl; if (n) { S.tpl = n; S.stage = 0; saveState(); renderBoard(); renderTopSub(); } };
  $('#btnEditTpl').onclick = () => openEditor(T.cur, false);
  $('#tplList').onclick = (e) => {
    const d = e.target.closest('[data-pick],[data-up],[data-down],[data-edit]'); if (!d) return;
    const L = T.list;
    if (d.dataset.pick !== undefined) { S.tpl = L[d.dataset.pick].name; saveState(); renderTemplates(); renderTopSub(); toast(`'${S.tpl}' 양식을 골랐습니다`); }
    const mv = (i, j) => { if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; T.save(); renderTemplates(); };
    if (d.dataset.up !== undefined) mv(+d.dataset.up, +d.dataset.up - 1);
    if (d.dataset.down !== undefined) mv(+d.dataset.down, +d.dataset.down + 1);
    if (d.dataset.edit !== undefined) openEditor(L[d.dataset.edit], false);
  };
  $('#btnTplNew').onclick = () => openEditor(normTemplate({ ...defaultTemplates()[0], name: uniqueName('새 양식') }), true);
  $('#btnTplCopy').onclick = () => openEditor({ ...T.cur, name: uniqueName(T.cur.name + ' 사본') }, true);
  $('#btnTplExport').onclick = () => exportTemplate(T.cur);
  $('#btnTplImport').onclick = () => { $('#tplFile').value = ''; $('#tplFile').click(); };
  $('#tplFile').onchange = (e) => { if (e.target.files[0]) importTemplateFile(e.target.files[0]); };
  $('#btnTplDefaults').onclick = () => {
    const add = defaultTemplates().filter((d) => !T.byName(d.name));
    if (!add.length) return toast('기본 양식이 모두 있습니다');
    T.list.push(...add); T.save(); renderTemplates(); toast(`${add.map((a) => a.name).join(', ')} 양식을 다시 넣었습니다`);
  };
  bindEditor();
  bindCompose();
  $('#btnPick').onclick = () => { $('#galInput').value = ''; $('#galInput').click(); };
  $('#galInput').onchange = (e) => onGalleryPick(Array.from(e.target.files || []));
  $('#btnGalClear').onclick = () => { S.gallery.forEach((x) => URL.revokeObjectURL(x.url)); S.gallery = []; renderGallery(); };
  $('#galMode').onclick = (e) => { const v = e.target.dataset.v; if (v) { S.galOpts.mode = v; renderGallery(); } };
  $('#galBurn').onclick = (e) => { const v = e.target.dataset.v; if (v) { S.galOpts.burn = v === '1'; renderGallery(); } };
  $('#galStage').onclick = (e) => { const v = e.target.dataset.v; if (v !== undefined) { S.galOpts.stage = +v; renderGallery(); } };
  $('#galGroup').oninput = (e) => { S.group = e.target.value; saveState(); };
  $('#btnGalApply').onclick = applyGallery;
  $('#upShowDone').onchange = renderUpload;
  $('#upList').onchange = (e) => {
    const d = e.target.dataset;
    if (d.id) { if (e.target.checked) S.upSel.add(d.id); else S.upSel.delete(d.id); renderUpload(); }
    if (d.day) {
      S.photos.filter((p) => dayKey(new Date(p.taken)) === d.day && ($('#upShowDone').checked || !p.uploaded))
        .forEach((p) => { if (e.target.checked) S.upSel.add(p.id); else S.upSel.delete(p.id); });
      renderUpload();
    }
  };
  $('#upQuality').onclick = (e) => { const v = e.target.dataset.v; if (v) { S.settings.quality = v; saveState(); renderUpload(); } };
  $('#btnDrive').onclick = driveUpload;
  $('#btnShare').onclick = shareUpload;
  $('#btnSetSave').onclick = () => {
    S.settings.clientId = $('#setClientId').value.trim();
    S.settings.root = cleanPart($('#setRoot').value) || '문학 사진대지 보드판';
    saveState(); LS.set('folders', {}); toast('설정을 저장했습니다');
  };
  $('#btnSetLogout').onclick = () => {
    if (Drive.token && window.google) google.accounts.oauth2.revoke(Drive.token, () => {});
    Drive.token = null; LS.set('folders', {}); toast('드라이브 연결을 끊었습니다');
  };
  $('#setBackup').onchange = (e) => { S.settings.backup = e.target.checked; saveState(); };
  $('#btnCleanUp').onclick = async () => {
    const done = (await DB.all()).filter((p) => p.uploaded);
    if (!done.length) return toast('정리할 사진이 없습니다');
    if (!(await confirmBox('앱에서 정리', `이미 드라이브에 올린 사진 ${done.length}장을 앱에서 지웁니다.\n(드라이브와 갤러리 사진은 그대로 남습니다)`, '정리', true))) return;
    for (const p of done) await DB.del(p.id);
    toast(`${done.length}장을 정리했습니다`);
  };
}

// ------------------------------------------------------------ 시작
function start() {
  T.load();
  if (!T.byName(S.tpl)) S.tpl = T.list[0].name;
  $('#splashVer').textContent = `v${APP.version}`;
  bind();
  go('home', false);
  setTimeout(() => {
    $('#app').hidden = false;
    $('#splash').classList.add('out');
    setTimeout(() => $('#splash').remove(), 400);
  }, 1100);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.__board = { drawBoard, buildNames, normTemplate, defaultTemplates, resolveFields, T, S, DB, finalFile };
start();
}
