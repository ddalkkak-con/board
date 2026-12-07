/* 사진 파일 안에 보드판 정보 넣기·읽기 (EXIF)
   - 넣기: UserComment(문자코드 8바이트 0 + UTF-8 JSON), DateTimeOriginal, Software
   - 읽기: UserComment / DateTimeOriginal
   PC '문학 사진대지 생성기'가 같은 칸을 읽는다. 규격: 문서/보드판앱_연동규격.md (v2) */
(function (root) {
  'use strict';
  const enc = new TextEncoder();

  function exifDate(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  // TIFF(리틀엔디언) 블록 만들기
  function buildTiff(entries0, entriesExif) {
    // entries: [{tag, type, value:Uint8Array, count}]  type 2=ASCII 4=LONG 7=UNDEFINED
    const ifdSize = (n) => 2 + n * 12 + 4;
    const n0 = entries0.length + 1; // + ExifIFD 포인터
    const nE = entriesExif.length;
    const ifd0Off = 8;
    const exifOff = ifd0Off + ifdSize(n0);
    let dataOff = exifOff + ifdSize(nE);
    const datas = [];
    const place = (e) => {
      if (e.value.length <= 4) return null;
      const off = dataOff;
      datas.push({ off, bytes: e.value });
      dataOff += e.value.length + (e.value.length % 2);
      return off;
    };
    const total = () => dataOff;
    const plan0 = entries0.map((e) => ({ e, off: place(e) }));
    const planE = entriesExif.map((e) => ({ e, off: place(e) }));
    const buf = new Uint8Array(total());
    const dv = new DataView(buf.buffer);
    buf.set([0x49, 0x49, 0x2a, 0x00]);
    dv.setUint32(4, ifd0Off, true);
    const writeIfd = (start, plan, extra) => {
      const all = plan.slice();
      if (extra) all.push(extra);
      all.sort((a, b) => a.e.tag - b.e.tag);
      dv.setUint16(start, all.length, true);
      all.forEach((p, i) => {
        const o = start + 2 + i * 12;
        dv.setUint16(o, p.e.tag, true);
        dv.setUint16(o + 2, p.e.type, true);
        dv.setUint32(o + 4, p.e.count, true);
        if (p.e.type === 4 && p.e.ptr !== undefined) dv.setUint32(o + 8, p.e.ptr, true);
        else if (p.off === null) buf.set(p.e.value, o + 8);
        else dv.setUint32(o + 8, p.off, true);
      });
      dv.setUint32(start + 2 + all.length * 12, 0, true);
    };
    writeIfd(ifd0Off, plan0, { e: { tag: 0x8769, type: 4, count: 1, ptr: exifOff, value: new Uint8Array(4) }, off: null });
    writeIfd(exifOff, planE, null);
    datas.forEach((d) => buf.set(d.bytes, d.off));
    return buf;
  }

  const ascii = (s) => { const b = enc.encode(s + '\0'); return b; };

  // jpeg: Uint8Array (캔버스가 만든 JPEG), board: 객체 → EXIF 들어간 Uint8Array
  function writeBoard(jpeg, board, date) {
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('JPEG가 아닙니다');
    const json = enc.encode(JSON.stringify(board));
    const uc = new Uint8Array(8 + json.length);
    uc.set(json, 8);
    const dt = ascii(exifDate(date || new Date()));
    const sw = ascii('MunHak Board App');
    const tiff = buildTiff(
      [{ tag: 0x0131, type: 2, count: sw.length, value: sw }, { tag: 0x0132, type: 2, count: dt.length, value: dt }],
      [{ tag: 0x9003, type: 2, count: dt.length, value: dt }, { tag: 0x9286, type: 7, count: uc.length, value: uc }]
    );
    const payloadLen = 6 + tiff.length;
    if (payloadLen + 2 > 65535) throw new Error('보드판 정보가 너무 깁니다');
    const app1 = new Uint8Array(4 + payloadLen);
    app1.set([0xff, 0xe1, ((payloadLen + 2) >> 8) & 0xff, (payloadLen + 2) & 0xff]);
    app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
    app1.set(tiff, 10);
    // 기존 APP1(EXIF)은 빼고 SOI 바로 뒤에 넣는다
    const parts = [jpeg.subarray(0, 2), app1];
    let i = 2;
    while (i + 4 <= jpeg.length && jpeg[i] === 0xff) {
      const m = jpeg[i + 1];
      if (m === 0xda || m === 0xd9) break;
      const len = (jpeg[i + 2] << 8) | jpeg[i + 3];
      const isExif = m === 0xe1 && jpeg[i + 4] === 0x45 && jpeg[i + 5] === 0x78;
      if (!isExif) parts.push(jpeg.subarray(i, i + 2 + len));
      i += 2 + len;
    }
    parts.push(jpeg.subarray(i));
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    parts.forEach((p) => { out.set(p, o); o += p.length; });
    return out;
  }

  // 읽기: {board, date} (없으면 null)
  function readExif(bytes) {
    const res = { board: null, date: null };
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return res;
    let i = 2;
    while (i + 4 <= bytes.length && bytes[i] === 0xff) {
      const m = bytes[i + 1];
      if (m === 0xda || m === 0xd9) break;
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (m === 0xe1 && bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 && bytes[i + 7] === 0x66) {
        try { parseTiff(bytes.subarray(i + 10, i + 2 + len), res); } catch (e) { /* 깨진 EXIF는 무시 */ }
        break;
      }
      i += 2 + len;
    }
    return res;
  }

  function parseTiff(t, res) {
    const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
    const le = t[0] === 0x49;
    const u16 = (o) => dv.getUint16(o, le);
    const u32 = (o) => dv.getUint32(o, le);
    const dec = new TextDecoder('utf-8');
    const entryData = (o) => {
      const type = u16(o + 2), count = u32(o + 4);
      const size = { 1: 1, 2: 1, 3: 2, 4: 4, 7: 1 }[type] * count || 0;
      const off = size <= 4 ? o + 8 : u32(o + 8);
      return t.subarray(off, off + size);
    };
    const readIfd = (off, cb) => {
      const n = u16(off);
      for (let k = 0; k < n; k++) cb(off + 2 + k * 12, u16(off + 2 + k * 12));
    };
    let exifPtr = 0;
    readIfd(u32(4), (o, tag) => { if (tag === 0x8769) exifPtr = u32(o + 8); });
    if (!exifPtr) return;
    readIfd(exifPtr, (o, tag) => {
      if (tag === 0x9003) {
        const s = dec.decode(entryData(o)).replace(/\0+$/, '');
        const m = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
        if (m) res.date = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
      } else if (tag === 0x9286) {
        const d = entryData(o);
        const head = d.subarray(0, 8);
        let txt;
        if (head[0] === 0x55 && head[1] === 0x4e) txt = new TextDecoder('utf-16le').decode(d.subarray(8));
        else txt = dec.decode(d.subarray(8));
        txt = txt.replace(/\0+$/, '').trim();
        if (txt.startsWith('{')) {
          try { const b = JSON.parse(txt); if (b && b.fields) res.board = b; } catch (e) { /* 무시 */ }
        }
      }
    });
  }

  root.BoardExif = { writeBoard, readExif, exifDate };
  if (typeof module !== 'undefined') module.exports = root.BoardExif;
})(typeof window !== 'undefined' ? window : globalThis);
