/* MKP Script Editor - core engine (no DOM). Works in browser/WebView and Node. */
(function (root) {
  'use strict';
  const XOR = 0xA7, ALIGN = 4, HEADER = 32, ENTRY = 32;

  /* ---------- CP932 (Shift-JIS) codec ---------- */
  const decoder = new TextDecoder('shift_jis');
  let encTable = null;
  function buildEncTable() {
    const t = new Uint16Array(65536);
    const leads = [];
    for (let l = 0x81; l <= 0x9F; l++) leads.push(l);
    for (let l = 0xE0; l <= 0xEC; l++) leads.push(l);
    for (let l = 0xFA; l <= 0xFC; l++) leads.push(l);   // IBM ext before NEC-selected (MS preference)
    leads.push(0xED, 0xEE);
    const buf = new Uint8Array(2);
    for (const l of leads) {
      for (let tr = 0x40; tr <= 0xFC; tr++) {
        if (tr === 0x7F) continue;
        buf[0] = l; buf[1] = tr;
        const s = decoder.decode(buf);
        if (s.length !== 1) continue;
        const c = s.charCodeAt(0);
        if (c === 0xFFFD || c < 0x80) continue;
        if (t[c] === 0) t[c] = (l << 8) | tr;
      }
    }
    for (let b = 0xA1; b <= 0xDF; b++) t[0xFF61 + b - 0xA1] = b;   // half-width katakana
    if (!t[0xA5]) t[0xA5] = 0x5C;
    if (!t[0x203E]) t[0x203E] = 0x7E;
    return t;
  }
  /** Encode a JS string to CP932. Unmappable chars become '?'. Returns {bytes, bad}. */
  function encodeCP932(str) {
    if (!encTable) encTable = buildEncTable();
    const out = new Uint8Array(str.length * 2);
    let n = 0, bad = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) { out[n++] = c; continue; }
      const v = encTable[c];
      if (v === 0) { out[n++] = 0x3F; bad++; continue; }
      if (v > 0xFF) { out[n++] = v >> 8; out[n++] = v & 0xFF; } else out[n++] = v;
    }
    return { bytes: out.subarray(0, n), bad };
  }
  /** Characters of `str` that CP932 cannot represent. */
  function unencodableChars(str, enc) {
    if (enc === 'utf-8') return [];
    if (!encTable) encTable = buildEncTable();
    const set = new Set();
    for (const ch of str) {
      const c = ch.codePointAt(0);
      if (c < 0x80) continue;
      if (c > 0xFFFF || encTable[c] === 0) set.add(ch);
    }
    return [...set];
  }
  function decodeCP932(bytes) { return decoder.decode(bytes); }

  /* ---------- Archive text encoding (UTF-8 or CP932) ---------- */
  const utf8Strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const utf8Loose = new TextDecoder('utf-8', { ignoreBOM: true });
  const utf8Encoder = new TextEncoder();
  /** 'utf-8' when every script is valid UTF-8 and at least one has non-ASCII bytes; otherwise 'cp932'. */
  function detectEncoding(byteArrays) {
    let nonAscii = false;
    for (const b of byteArrays) {
      for (let i = 0; i < b.length; i++) if (b[i] >= 0x80) { nonAscii = true; break; }
      try { utf8Strict.decode(b); } catch (e) { return 'cp932'; }
    }
    return nonAscii ? 'utf-8' : 'cp932';
  }
  function decodeText(bytes, enc) { return enc === 'utf-8' ? utf8Loose.decode(bytes) : decodeCP932(bytes); }
  function encodeText(str, enc) { return enc === 'utf-8' ? { bytes: utf8Encoder.encode(str), bad: 0 } : encodeCP932(str); }

  /* ---------- MKH / MKP archive ---------- */
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  function put32(b, o, v) { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function xorInPlace(b) { for (let i = 0; i < b.length; i++) b[i] ^= XOR; return b; }

  function parseArchive(mkh, mkp) {
    const magic = String.fromCharCode(mkh[0], mkh[1], mkh[2]);
    if (magic !== 'mkp' || mkh[3] !== 0) throw new Error('Not an MKH index file (bad signature)');
    const count = u32(mkh, 16);
    if (HEADER + count * ENTRY > mkh.length) throw new Error('MKH index is truncated');
    const scripts = [];
    for (let k = 0; k < count; k++) {
      const e = new Uint8Array(mkh.subarray(HEADER + k * ENTRY, HEADER + (k + 1) * ENTRY));
      xorInPlace(e);
      const off = u32(e, 0), size = u32(e, 4), nl = e[8];
      let name = '';
      for (let j = 0; j < nl; j++) name += String.fromCharCode(e[9 + j]);
      if (off + size > mkp.length) throw new Error('MKP is smaller than the index expects (' + name + '). Wrong file pair?');
      const data = new Uint8Array(mkp.subarray(off, off + size));
      xorInPlace(data);
      scripts.push({ name, bytes: data });
    }
    return { header: new Uint8Array(mkh.subarray(0, HEADER)), scripts, encoding: detectEncoding(scripts.map(x => x.bytes)) };
  }

  function buildArchive(scripts, header, enc) {
    const encoded = scripts.map(s => encodeText(s.text, enc).bytes);
    let pos = 0; const offs = [];
    for (const e of encoded) { offs.push(pos); pos += e.length; pos = Math.ceil(pos / ALIGN) * ALIGN; }
    const mkp = new Uint8Array(pos);                       // zero padding
    encoded.forEach((e, i) => mkp.set(e, offs[i]));
    xorInPlace(mkp);
    const mkh = new Uint8Array(HEADER + scripts.length * ENTRY);
    if (header) mkh.set(header.subarray(0, HEADER)); else { mkh.set([0x6d, 0x6b, 0x70, 0, 0x76, 0x31, 0x30, 0x30]); }
    put32(mkh, 8, mkh.length); put32(mkh, 12, pos); put32(mkh, 16, scripts.length);
    scripts.forEach((s, i) => {
      const e = new Uint8Array(ENTRY);
      put32(e, 0, offs[i]); put32(e, 4, encoded[i].length);
      const nm = s.name; if (nm.length > 23) throw new Error('Script name too long: ' + nm);
      e[8] = nm.length; for (let j = 0; j < nm.length; j++) e[9 + j] = nm.charCodeAt(j);
      xorInPlace(e); mkh.set(e, HEADER + i * ENTRY);
    });
    return { mkh, mkp };
  }

  /* ---------- Script line model ---------- */
  const K = { TEXT: 0, NAME: 1, BRK: 2, CMD: 3, COMMENT: 4, SELECT: 5, OPT: 6, LABEL: 7, NEXT: 8, BLANK: 9 };
  const KIND_NAMES = ['text', 'name', 'page', 'cmd', 'comment', 'select', 'option', 'label', 'next', 'blank'];

  function makeScript(name, bytes, enc) {
    const text = decodeText(bytes, enc);
    const lines = text.split('\r\n').map(t => ({ t, o: t }));
    return { name, base: name.replace(/\.src$/i, ''), lines, kinds: null, structDirty: false, origCount: lines.length };
  }
  const NAME_RE = /^【.*】$/;
  function computeKinds(sc) {
    const L = sc.lines, n = L.length, k = new Uint8Array(n);
    let optLeft = 0;
    for (let i = 0; i < n; i++) {
      const t = L[i].t;
      if (optLeft > 0) { k[i] = K.OPT; optLeft--; continue; }
      if (t === '') { k[i] = K.BLANK; continue; }
      const c = t.charCodeAt(0);
      if (c === 35) {
        const w = t.slice(1).split(/\s/, 1)[0];
        if (w === 'select') { k[i] = K.SELECT; optLeft = Math.max(0, t.trim().split(/\s+/).length - 1); }
        else if (w === 'label') k[i] = K.LABEL;
        else if (w === 'next') k[i] = K.NEXT;
        else k[i] = K.CMD;
      } else if (c === 59) k[i] = K.COMMENT;
      else if (t.trim() === '*') k[i] = K.BRK;
      else if (NAME_RE.test(t)) k[i] = K.NAME;
      else k[i] = K.TEXT;
    }
    sc.kinds = k; return k;
  }
  const kindsOf = sc => sc.kinds || computeKinds(sc);
  /** Page block of contiguous TEXT lines containing line i -> [start,end] inclusive */
  function textBlock(sc, i) {
    const k = kindsOf(sc); let a = i, b = i;
    while (a > 0 && k[a - 1] === K.TEXT) a--;
    while (b < k.length - 1 && k[b + 1] === K.TEXT) b++;
    return [a, b];
  }
  /** Speaker of a text line (name tag precedes the page's text). */
  function speakerOf(sc, i) {
    const k = kindsOf(sc);
    if (k[i] === K.NAME) return sc.lines[i].t.slice(1, -1);
    if (k[i] !== K.TEXT) return null;
    let a = i; while (a > 0 && k[a - 1] === K.TEXT) a--;
    return (a > 0 && k[a - 1] === K.NAME) ? sc.lines[a - 1].t.slice(1, -1) : null;
  }
  /** All distinct names -> Map(name -> {count, scripts:Set}) */
  function collectNames(scripts) {
    const m = new Map();
    for (const sc of scripts) {
      const k = kindsOf(sc);
      for (let i = 0; i < k.length; i++) if (k[i] === K.NAME) {
        const nm = sc.lines[i].t.slice(1, -1);
        let e = m.get(nm); if (!e) m.set(nm, e = { count: 0, scripts: new Set() });
        e.count++; e.scripts.add(sc.base);
      }
    }
    return m;
  }
  /** Parse a #select block at line i. */
  function parseSelect(sc, i) {
    const L = sc.lines, k = kindsOf(sc);
    const labels = L[i].t.trim().split(/\s+/).slice(1);
    const opts = [];
    for (let j = 0; j < labels.length; j++) {
      const idx = i + 1 + j, label = labels[j];
      let labelLine = -1;
      for (let p = i + 1 + labels.length; p < Math.min(L.length, i + 1 + labels.length + 400); p++) {
        if (k[p] === K.LABEL && L[p].t.trim().split(/\s+/)[1] === label) { labelLine = p; break; }
      }
      let nextLine = -1, target = null;
      if (labelLine >= 0 && labelLine + 1 < L.length && k[labelLine + 1] === K.NEXT) {
        nextLine = labelLine + 1; target = L[nextLine].t.trim().split(/\s+/)[1] || '';
      }
      opts.push({ idx: idx < L.length ? idx : -1, label, labelLine, nextLine, target, text: idx < L.length ? L[idx].t : '' });
    }
    // context: the last few text lines before the select
    const ctx = []; let p = i - 1;
    while (p >= 0 && ctx.length < 4 && (k[p] === K.TEXT || k[p] === K.BRK || k[p] === K.NAME)) { if (k[p] === K.TEXT) ctx.unshift(L[p].t); p--; }
    return { line: i, labels, opts, context: ctx.join('') };
  }

  /* ---------- Search / replace matcher ---------- */
  function normChar(c) {
    if (c < 128) return (c >= 65 && c <= 90) ? c + 32 : c;
    if (c >= 0xFF01 && c <= 0xFF5E) { c -= 0xFEE0; return (c >= 65 && c <= 90) ? c + 32 : c; }
    if (c === 0x3000 || c === 0xA0) return 32;
    if (c >= 0x30A1 && c <= 0x30F6) return c - 0x60;                 // katakana -> hiragana
    const l = String.fromCharCode(c).toLowerCase();
    return l.length === 1 ? l.charCodeAt(0) : c;
  }
  function normalize(s) {
    let plain = true;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (normChar(c) !== c) { plain = false; break; } }
    if (plain) return s;
    let out = '';
    const a = new Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = normChar(s.charCodeAt(i));
    for (let i = 0; i < a.length; i += 8192) out += String.fromCharCode.apply(null, a.slice(i, i + 8192));
    return out;
  }
  /**
   * mode: 'exact' (case-sensitive literal) | 'loose' (ignore case, full/half width, hiragana/katakana) | 'regex'
   * whole: only lines that equal the query / whole line matched
   */
  function makeMatcher(o) {
    const q = o.query || '', mode = o.mode || 'exact', whole = !!o.whole;
    const res = { valid: q.length > 0, error: null, mode };
    if (!q.length) { res.find = () => []; res.replace = () => null; return res; }
    if (mode === 'regex') {
      let re = null; const src = whole ? '^(?:' + q + ')$' : q;
      const fl = 'g' + (o.matchCase ? '' : 'i');
      try { re = new RegExp(src, fl + 'u'); } catch (e1) { try { re = new RegExp(src, fl); } catch (e2) { res.valid = false; res.error = String(e2.message || e2); } }
      if (!re) { res.find = () => []; res.replace = () => null; return res; }
      res.find = (t) => { const r = []; re.lastIndex = 0; let m; while ((m = re.exec(t))) { if (m[0].length === 0) { re.lastIndex++; continue; } r.push([m.index, m.index + m[0].length]); } return r; };
      res.replace = (t, rep) => { if (!res.find(t).length) return null; re.lastIndex = 0; return t.replace(re, rep); };
      return res;
    }
    const loose = mode === 'loose', nq = loose ? normalize(q) : q;
    res.find = (t) => {
      const h = loose ? normalize(t) : t, r = []; let p = 0;
      if (whole) return (h === nq) ? [[0, t.length]] : [];
      while ((p = h.indexOf(nq, p)) !== -1) { r.push([p, p + nq.length]); p += nq.length; }
      return r;
    };
    res.replace = (t, rep) => {
      const r = res.find(t); if (!r.length) return null;
      let out = '', last = 0; for (const [s, e] of r) { out += t.slice(last, s) + rep; last = e; }
      return out + t.slice(last);
    };
    return res;
  }

  const api = { K, KIND_NAMES, encodeCP932, decodeCP932, detectEncoding, decodeText, encodeText, unencodableChars, parseArchive, buildArchive, makeScript, computeKinds, kindsOf, textBlock, speakerOf, collectNames, parseSelect, makeMatcher, normalize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MK = api;
})(typeof window !== 'undefined' ? window : globalThis);
