/* 딸깍 보드판 — 휴대폰 웹앱
   보드판 정보 → 기본 카메라로 촬영 → 보드판 합성(보이기/숨기기) → 앱 + 갤러리 저장 → 구글 드라이브 업로드
   보드판 정보는 사진 파일 안(EXIF)과 파일 이름에 함께 남아 PC '딸깍 사진대지'가 읽는다. */
{
'use strict';
const APP = { name: '딸깍 보드판', version: '1.0.1', kind: 'sajin-board-template' };
// 업데이트하면 버전과 바뀐 점을 여기에 한 줄 추가 → 새 버전으로 처음 켤 때 메인 화면에 잠깐 알려 줌
// 테스트 기간: 무료. 의견·문제 신고용 구글 폼 주소 (폼을 만든 뒤 여기에 넣기)
const TEST_BUILD = true;
const FEEDBACK_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSf4TAmCipqUuLfaErlI9rAtLzObjbMvVl4x7i7eNgrdFp2TZg/viewform';
const CHANGES = {
  '1.0.1': '업로드 화면에 [카톡 등 다른 앱으로 보내기]가 생겼어요 (보내기 전 주의사항 안내)',
  '1.0.0': '딸깍 보드판으로 새롭게 시작해요',
};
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
  settings: Object.assign({ backup: true, backupMode: '', quality: '2000' }, LS.get('settings', {})),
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
const TITLES = { home: '딸깍 보드판', board: '보드판 정보', templates: '양식 관리', edit: '양식 편집',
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

// 갤러리 백업 — 찍을 때마다 / 모아서 / 안 함
const backupMode = () => S.settings.backupMode || (S.settings.backup === false ? 'off' : 'each');
async function prepareFiles(recs) { const files = []; for (const r of recs) files.push(await finalFile(r, 0)); return files; }
// files를 미리 만들어 두고, 버튼을 누른 순간 바로 호출 (아이폰 공유 화면은 누른 직후에만 열림)
async function saveFilesToGallery(recs, files) {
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
async function backupToGallery(recs) { return saveFilesToGallery(recs, await prepareFiles(recs)); }

function openFeedback() {
  if (!FEEDBACK_URL) { toast('의견 보내기 창구를 준비하고 있어요'); return; }
  const info = `앱 ${APP.version} · ${isIOS ? '아이폰' : /Android/i.test(navigator.userAgent) ? '안드로이드' : 'PC'} · ${navigator.userAgent.slice(0, 120)}`;
  try { navigator.clipboard.writeText(info).then(() => toast('기기 정보를 복사했어요. 폼 내용 칸에 붙여넣어 주세요'), () => {}); } catch (e) { /* 복사 못 해도 괜찮음 */ }
  window.open(FEEDBACK_URL, '_blank');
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
  $('#homeNote').textContent = `${TEST_BUILD ? '테스트 버전(무료) · ' : ''}v${APP.version} · 사진과 보드판 정보는 이 휴대폰에만 저장되고, 업로드할 때만 드라이브로 갑니다.`;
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
  $('#edNamePreview').innerHTML = `예시) 추천 폴더: <b>${esc(folderText(n.folder))}</b><br>파일 이름: <b>${esc(n.stem)}_001.jpg</b>`;
}
const folderText = (f) => (f.length ? f.join(' / ') : '(폴더 지정 안 함)');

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
function openCamera() { $('#camInput').value = ''; $('#camInput').click(); }
function shoot() { if (T.cur.stages.length) stageChooser(); else openCamera(); }

// 비교(전·중·후) 양식: 어떤 묶음의 어떤 사진을 찍을지 고른 뒤 카메라를 연다
function groupStatus(tpl) {
  const map = new Map();       // 묶음 → {stages:Set, last}
  (S.photos || []).forEach((p) => {
    const pr = p.board && p.board.pair;
    if (p.template !== tpl.name || !pr || !pr.group) return;
    const g = map.get(pr.group) || { stages: new Set(), last: 0 };
    g.stages.add(tpl.stages.indexOf(pr.side)); g.last = Math.max(g.last, p.created);
    map.set(pr.group, g);
  });
  return [...map.entries()].sort((a, b) => b[1].last - a[1].last).slice(0, 12);
}
function nextGroupName(list) {
  const last = list.length ? list[0][0] : (S.group || '');
  const m = last.match(/^(.*?)(\d+)$/);
  if (m) return m[1] + String(+m[2] + 1).padStart(m[2].length, '0');
  return last ? last + '-2' : '묶음-01';
}
async function stageChooser() {
  const tpl = T.cur;
  S.photos = await DB.all().catch(() => []);
  const list = groupStatus(tpl);
  const firstMissing = (g) => { const st = (list.find((x) => x[0] === g) || [0, { stages: new Set() }])[1].stages; const i = tpl.stages.findIndex((_, k) => !st.has(k)); return i < 0 ? 0 : i; };
  let group = nextGroupName(list), stage = 0;
  const html = `<p>같은 묶음 이름끼리 PC에서 전·후가 짝지어집니다. 전이나 후만 찍어도 됩니다.</p>
    <label class="lbl">묶음</label>
    <div class="grp-new"><input class="inp" id="chGroup" value="${esc(group)}" placeholder="예: 균열-01"><span class="tag-new">새 묶음</span></div>
    ${list.length ? `<label class="lbl">이어서 찍기 (최근 묶음)</label><div class="grp-list">${list.map(([g, v]) => `<button class="grp" data-g="${esc(g)}"><b>${esc(g)}</b><span>${tpl.stages.map((s, k) => `<i class="${v.stages.has(k) ? 'ok' : ''}">${esc(s.replace(/^조치\s*/, ''))}${v.stages.has(k) ? ' ✓' : ''}</i>`).join('')}</span></button>`).join('')}</div>` : ''}
    <label class="lbl">찍을 사진</label>
    <div class="seg big" id="chStage">${tpl.stages.map((s, k) => `<button data-v="${k}" class="${k === stage ? 'on' : ''}">${esc(s)}</button>`).join('')}</div>`;
  const ready = modal('어떤 사진을 찍을까요?', html, [
    { label: '취소', value: false },
    { label: '📷 촬영', primary: true, value: true, onClick: () => {
      group = $('#chGroup').value.trim();
      if (!group) { toast('묶음 이름을 입력하세요'); return 'keep'; }
      S.group = group; S.stage = stage; saveState();
      openCamera();                 // 버튼을 누른 그 순간에 카메라를 열어야 휴대폰이 막지 않음
    } },
  ]);
  const body = $('#mBody');
  const setStage = (k) => { stage = k; body.querySelectorAll('#chStage button').forEach((b) => b.classList.toggle('on', +b.dataset.v === k)); };
  const markNew = () => { const v = $('#chGroup').value.trim(); body.querySelector('.tag-new').hidden = list.some(([g]) => g === v); body.querySelectorAll('.grp').forEach((b) => b.classList.toggle('on', b.dataset.g === v)); };
  body.onclick = (e) => {
    const g = e.target.closest('.grp'); const st = e.target.closest('#chStage button');
    if (g) { $('#chGroup').value = g.dataset.g; setStage(firstMissing(g.dataset.g)); markNew(); }
    if (st) setStage(+st.dataset.v);
  };
  body.oninput = markNew;
  await ready;
}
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
    modal('사진을 열 수 없습니다', `<p>${esc(e.message || e)}</p>`, [{ label: '문제 신고', onClick: () => { openFeedback(); } }, { label: '확인', primary: true, value: true }]); back();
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
  $('#cmpName').innerHTML = `저장 이름: <b>${esc(n.stem)}_###.jpg</b><br>추천 폴더: ${esc(folderText(n.folder))}`;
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
      await afterSave(rec);
    } catch (e) {
      modal('저장 실패', `<p>${esc(e.message || e)}</p><p>휴대폰 저장 공간을 확인하세요.</p>`, [{ label: '문제 신고', onClick: () => { openFeedback(); } }, { label: '확인', primary: true, value: true }]);
    } finally { $('#btnSave').disabled = false; }
  };
}
async function afterSave(rec) {
  const next = [{ label: '메인으로', value: 'home' }, { label: '다음 사진 찍기', value: 'next', primary: true }];
  const pr = rec.board.pair;
  let html = `<p><b>${esc(rec.fileName)}</b><br>앱에 저장했습니다.${pr ? `<br>묶음 <b>${esc(pr.group || '(없음)')}</b> · ${esc(pr.side)}` : ''}</p>`;
  const mode = backupMode();
  if (mode === 'each' && !isIOS) {
    backupToGallery([rec]).catch(() => {});
    html += '<p>갤러리(다운로드 폴더)에도 백업했습니다.</p>';
  }
  if (mode === 'each' && isIOS) {
    const files = await prepareFiles([rec]).catch(() => null);
    html += '<p>아래 [사진첩에 백업]을 누르고 공유 화면에서 <b>[이미지 저장]</b>을 고르세요.<br><small>여러 장을 한 번에 하려면 설정에서 백업을 "모아서"로 바꾸세요.</small></p>';
    if (files) next.unshift({ label: '사진첩에 백업', onClick: async () => {
      try { if (await saveFilesToGallery([rec], files)) toast('사진첩 백업 완료'); } catch (e) { toast('백업하지 못했습니다'); }
      return 'keep';
    } });
  }
  if (mode === 'batch') html += '<p>사진첩 백업은 [업로드] 화면에서 모아서 한 번에 할 수 있어요.</p>';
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
      <span class="t"><b>${esc(p.fileName)}</b><br><small>${esc(folderText(p.folder))} · ${esc(p.template)}${p.board.pair ? ' · ' + esc((p.board.pair.group || '묶음 없음') + ' ' + p.board.pair.side) : ''}${p.board.board_burned ? '' : ' · 보드판 숨김'}</small></span>
      ${p.uploaded ? '<span class="st">올림</span>' : ''}${p.backedUp ? '' : '<span class="st nb">백업 전</span>'}</label>`).join('')}</div>`).join('')
    : '<p class="empty">올릴 사진이 없습니다.<br>사진을 찍거나 갤러리에서 불러오세요.</p>';
  $('#upActions').hidden = !list.length;
  renderBackupCard();
  $$('#upQuality button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.settings.quality));
  $('#upQualityHint').textContent = { orig: '찍은 크기 그대로 올립니다 (장당 3~8MB).', 2000: '사진대지에 충분한 화질입니다 (장당 약 1MB).', 1280: '가장 가볍게 올립니다 (장당 약 0.4MB).' }[S.settings.quality];
  const folders = [...new Set(list.filter((p) => S.upSel.has(p.id)).map((p) => folderText(p.folder)))];
  $('#upDriveHint').innerHTML = `공유 화면에서 <b>드라이브</b>를 고르고, 저장할 폴더를 선택하세요.` +
    (folders.length ? `<br>추천 폴더: <b>${esc(folders.slice(0, 3).join(', '))}</b>${folders.length > 3 ? ' 외' : ''}` : '') +
    '<br>보드판 정보는 사진 파일 안과 파일 이름에 들어 있어 PC 프로그램이 그대로 읽습니다.';
}
const selectedPhotos = () => S.photos.filter((p) => S.upSel.has(p.id));
const qualitySide = () => (S.settings.quality === 'orig' ? 0 : +S.settings.quality);

// 아직 갤러리에 백업 안 한 사진을 모아서 한 번에 (아이폰 공유는 한 번에 20장씩)
let BK = null;      // {recs, files}
async function renderBackupCard() {
  const left = (S.photos || []).filter((p) => !p.backedUp);
  const box = $('#bkCard');
  box.hidden = !left.length || backupMode() === 'off';
  if (box.hidden) return;
  const btn = $('#btnBackup');
  if (BK && BK.files) { btn.textContent = `📥 지금 ${BK.files.length}장 ${isIOS ? '사진첩에' : '갤러리에'} 저장`; btn.classList.add('primary'); }
  else { btn.textContent = `안 백업한 사진 ${left.length}장 ${isIOS ? '사진첩' : '갤러리'}에 저장`; btn.classList.remove('primary'); }
  $('#bkHint').textContent = isIOS ? `한 번에 최대 20장씩 공유 화면이 열려요. [이미지 저장]을 고르세요.` : '휴대폰의 다운로드 앨범에 저장됩니다.';
}
async function backupBatch() {
  const btn = $('#btnBackup');
  if (BK && BK.files) {                          // 2단계: 누른 순간 바로 저장
    const { recs, files } = BK; BK = null;
    try { if (await saveFilesToGallery(recs, files)) toast(`${recs.length}장 백업 완료`); } catch (e) { toast('백업하지 못했습니다'); }
    S.photos = await DB.all(); renderBackupCard(); renderUpload();
    return;
  }
  const recs = (S.photos || []).filter((p) => !p.backedUp).slice(0, isIOS ? 20 : 50);
  if (!recs.length) return;
  btn.disabled = true; btn.textContent = '사진 준비 중…';
  try { BK = { recs, files: await prepareFiles(recs) }; } catch (e) { BK = null; toast('사진을 준비하지 못했습니다'); }
  btn.disabled = false;
  if (!isIOS && BK) return backupBatch();         // 안드로이드는 바로 저장
  renderBackupCard();
}

async function deleteSelected() {
  const recs = selectedPhotos();
  if (!recs.length) return toast('지울 사진을 고르세요');
  const notUp = recs.filter((r) => !r.uploaded).length;
  const ok = await confirmBox('사진 삭제', `고른 사진 ${recs.length}장을 앱에서 지웁니다.` +
    (notUp ? `\n이 중 ${notUp}장은 아직 올리지 않은 사진입니다.` : '') + '\n(갤러리·드라이브에 저장된 사진은 그대로 남습니다)', '삭제', true);
  if (!ok) return;
  for (const r of recs) { await DB.del(r.id); S.upSel.delete(r.id); }
  toast(`${recs.length}장을 지웠습니다`);
  renderUpload();
}

async function shareUpload() {
  const recs = selectedPhotos(); if (!recs.length) return toast('올릴 사진을 고르세요');
  const prog = $('#upProg'); prog.hidden = false; prog.querySelector('span').textContent = '파일 준비 중…';
  try {
    const files = [];
    for (const r of recs) files.push(await finalFile(r, qualitySide()));
    prog.hidden = true;
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files });
      if (await confirmBox('보내기 완료?', '드라이브(또는 다른 앱)에 저장을 마쳤나요?\n[예]를 누르면 이 사진들을 "올림"으로 표시합니다.', '예')) {
        for (const r of recs) { r.uploaded = true; r.uploadedAt = Date.now(); await DB.put(r); }
      }
    } else {
      files.forEach((f) => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); });
      toast('공유를 지원하지 않아 파일로 내려받았습니다');
    }
  } catch (e) { if (e.name !== 'AbortError') modal('공유 실패', `<p>${esc(e.message || e)}</p>`); } finally { prog.hidden = true; renderUpload(); }
}

// 카톡 등 다른 앱: 파일 이름이 바뀌고(일반 화질이면) 보드판 정보가 지워질 수 있어 먼저 알려준다
async function shareOther() {
  if (!selectedPhotos().length) return toast('올릴 사진을 고르세요');
  if (LS.get('skipKakaoWarn', false)) return shareUpload();
  const ok = await modal('카톡으로 보내기 전에 확인해 주세요', `
    <p>⚠️ 카카오톡으로 보내면</p>
    <ul class="warn-list">
      <li>파일 이름이 <b>'KakaoTalk_날짜'</b>로 바뀌어요</li>
      <li><b>'일반 화질'</b>로 보내면 사진 안의 보드판 정보가 지워질 수 있어요<br>→ PC 프로그램에서 칸 자동 입력이 안 돼요</li>
    </ul>
    <p>카톡으로 보낼 때는 사진 보내기 화면에서 <b>'원본'</b> 화질을 골라 주세요.<br>가능하면 <b>구글 드라이브로 보내기</b>를 추천해요.</p>
    <label class="chk"><input type="checkbox" id="kakaoSkip"> 다시 보지 않기</label>`,
    [{ label: '취소', value: false }, { label: '그래도 보내기', value: true, primary: true,
       onClick: () => { if ($('#kakaoSkip')?.checked) LS.set('skipKakaoWarn', true); } }]);
  if (ok) shareUpload();
}

// ------------------------------------------------------------ 설정
function renderSettings() {
  $$('#setBackupMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === backupMode()));
  $('#setBackupHint').textContent = { each: isIOS ? '저장할 때마다 [사진첩에 백업] 버튼이 나옵니다.' : '저장할 때마다 다운로드 앨범에 자동으로 백업됩니다.',
    batch: '[업로드] 화면에서 안 백업한 사진을 모아서 한 번에 저장합니다. (아이폰 추천)',
    off: '갤러리에 백업하지 않습니다. 앱 데이터가 지워지면 사진도 사라지니 주의하세요.' }[backupMode()];
  $('#setVer').textContent = `${TEST_BUILD ? '테스트 버전(무료) ' : '버전 '}${APP.version}`;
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
  $('#btnShare').onclick = shareUpload;
  $('#btnShareOther').onclick = shareOther;
  $('#btnUpDelete').onclick = deleteSelected;
  $('#setBackupMode').onclick = (e) => { const v = e.target.dataset.v; if (v) { S.settings.backupMode = v; saveState(); renderSettings(); } };
  $('#btnBackup').onclick = backupBatch;
  $$('[data-feedback]').forEach((b) => { b.onclick = openFeedback; });
  $('#btnCleanUp').onclick = async () => {
    const done = (await DB.all()).filter((p) => p.uploaded);
    if (!done.length) return toast('정리할 사진이 없습니다');
    if (!(await confirmBox('앱에서 정리', `이미 드라이브에 올린 사진 ${done.length}장을 앱에서 지웁니다.\n(드라이브와 갤러리 사진은 그대로 남습니다)`, '정리', true))) return;
    for (const p of done) await DB.del(p.id);
    toast(`${done.length}장을 정리했습니다`);
  };
}

// ------------------------------------------------------------ 시작
// 카카오톡·네이버 등 앱 안 브라우저는 파일 저장이 깨지므로 휴대폰 기본 브라우저로 연다
function escapeInApp() {
  const ua = navigator.userAgent;
  const inApp = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|everytimeApp|SamsungBrowser\/.*CrossApp/i.test(ua);
  if (!inApp) return false;
  const url = location.href;
  if (/KAKAOTALK/i.test(ua)) { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url); }
  const isAndroid = /Android/i.test(ua);
  const chrome = isAndroid ? `intent://${url.replace(/^https?:\/\//, '')}#Intent;scheme=https;package=com.android.chrome;end` : url;
  setTimeout(() => {
    modal('기본 브라우저로 열어 주세요',
      `<p>지금은 <b>카카오톡 등 다른 앱 안의 브라우저</b>로 열려 있어서 사진 저장이 제대로 되지 않습니다.</p>
       <p>${isAndroid ? '아래 버튼으로 <b>크롬</b>에서 열고, 크롬 메뉴(⋮) → <b>앱 설치(홈 화면에 추가)</b>를 해 주세요.'
         : '오른쪽 아래(또는 위) 메뉴에서 <b>사파리로 열기</b>를 누른 뒤, 공유 → <b>홈 화면에 추가</b>를 해 주세요.'}</p>`,
      [{ label: '그냥 쓰기', value: 0 }, ...(isAndroid ? [{ label: '크롬으로 열기', value: 1, primary: true, onClick: () => { location.href = chrome; return 'keep'; } }] : [])]);
  }, 1300);
  return true;
}

// 자동 업데이트 뒤 처음 켜졌을 때만 바뀐 점 알림 (누를 것 없이 잠깐 보였다 사라짐)
function notifyUpdate() {
  const last = LS.get('lastVersion', null);
  LS.set('lastVersion', APP.version);
  if (!last || cmpVer(APP.version, last) <= 0) return;   // 같거나 예전 번호(이름 바꾸며 1.0.0으로 초기화)면 조용히
  const vs = Object.keys(CHANGES).filter((v) => cmpVer(v, last) > 0 && cmpVer(v, APP.version) <= 0).sort(cmpVer).reverse();
  const what = vs.map((v) => CHANGES[v]).slice(0, 2).join(' · ');
  setTimeout(() => toast(`✓ ${APP.version} 버전으로 업데이트됐어요${what ? ' · ' + what : ''}`, 4500), 1500);
}
function cmpVer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); }
  return 0;
}

function start() {
  T.load();
  if (!T.byName(S.tpl)) S.tpl = T.list[0].name;
  $('#splashVer').textContent = `${TEST_BUILD ? '테스트 버전 · ' : ''}v${APP.version}`;
  $('#testBadge').hidden = !TEST_BUILD;
  bind();
  go('home', false);
  setTimeout(() => {
    $('#app').hidden = false;
    $('#splash').classList.add('out');
    setTimeout(() => $('#splash').remove(), 400);
  }, 1100);
  if (!escapeInApp()) notifyUpdate();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.__board = { drawBoard, buildNames, normTemplate, defaultTemplates, resolveFields, T, S, DB, finalFile };
start();
}
