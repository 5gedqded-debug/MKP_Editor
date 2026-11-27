/* MKP Script Editor - UI */
(function () {
  'use strict';
  const { K, KIND_NAMES } = MK;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tick = () => new Promise(r => setTimeout(r, 30));
  const NA = window.Android || null;                       // native bridge (Android shell)
  const SCOPE_OF = ['text', 'name', 'cmd', 'cmd', 'comment', 'choice', 'choice', 'cmd', 'cmd', 'cmd'];
  const KIND_LABEL = { text: 'text', name: 'name', page: 'page break', cmd: 'command', comment: 'comment', select: 'choice', option: 'choice option', label: 'label', next: 'jump', blank: 'blank' };

  const S = { scripts: [], header: null, encoding: 'cp932', src: {}, fp: '', undo: [], loaded: false, overwriteOk: false };
  const F = { q: '', mode: 'exact', whole: false, matchCase: false, scope: { text: true, name: true, choice: true, cmd: false, comment: false },
    file: -1, speaker: '', rep: '', replaceMode: false, items: [], start: 0, end: 0, matchLines: 0, matchCount: 0, excluded: new Set(), matcher: null, err: '' };
  const PAGE = 80;

  /* ---------- helpers ---------- */
  const idOf = (si, i) => S.scripts[si].base + ':' + (i + 1);
  const isMod = l => l.o !== l.t;
  function toast(msg, actLabel, act, ms) {
    $('#toastTxt').textContent = msg; const b = $('#toastBtn');
    if (actLabel) { b.hidden = false; b.textContent = actLabel; b.onclick = () => { $('#toast').hidden = true; act && act(); }; } else b.hidden = true;
    $('#toast').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => $('#toast').hidden = true, ms || 4500);
  }
  function busy(msg) { $('#busyTxt').textContent = msg || 'Working…'; $('#busy').hidden = !msg; }
  function modal(o) {
    const w = $('#modalWrap'), m = $('#modal');
    m.innerHTML = '<h3>' + esc(o.title || '') + '</h3><div id="mbody">' + (o.html || '') + '</div><div class="macts"></div>';
    const acts = m.querySelector('.macts');
    (o.actions || [{ label: 'OK' }]).forEach(a => {
      const b = document.createElement('button'); b.className = 'btn ' + (a.cls || ''); b.textContent = a.label;
      b.onclick = () => { const r = a.fn ? a.fn(m) : undefined; if (r !== false) closeModal(); };
      acts.appendChild(b);
    });
    w.hidden = false; const f = m.querySelector('input'); if (f && o.focus) { f.focus(); f.select(); }
    return m;
  }
  function closeModal() { $('#modalWrap').hidden = true; }
  const bodyHL = (t, ranges) => {
    if (!ranges || !ranges.length) return esc(t);
    let out = '', last = 0; for (const [s, e] of ranges) { out += esc(t.slice(last, s)) + '<mark>' + esc(t.slice(s, e)) + '</mark>'; last = e; }
    return out + esc(t.slice(last));
  };

  /* ---------- undo ---------- */
  function pushUndo(e) { S.undo.push(e); if (S.undo.length > 300) S.undo.shift(); updateUndo(); scheduleDraft(); }
  function updateUndo() { $('#undoBtn').disabled = !S.undo.length; $('#undoN').textContent = S.undo.length || ''; }
  function invalidate(sis) { sis.forEach(si => { S.scripts[si].kinds = null; }); }
  function doUndo() {
    const e = S.undo.pop(); if (!e) return;
    if (e.type === 'set') { e.ops.forEach(o => { o.l.t = o.from; }); invalidate(e.sis); }
    else if (e.type === 'splice') { const sc = S.scripts[e.si]; sc.lines.splice(e.at, e.inserted.length, ...e.removed); invalidate([e.si]); }
    updateUndo(); scheduleDraft(); refreshAll(); toast('Undone');
  }
  /** ops: [{l, si, from, to}] — applies and records as ONE undo step */
  function applyOps(ops) {
    ops = ops.filter(o => o.from !== o.to); if (!ops.length) return 0;
    ops.forEach(o => { o.l.t = o.to; });
    const sis = [...new Set(ops.map(o => o.si))]; invalidate(sis);
    pushUndo({ type: 'set', ops, sis }); return ops.length;
  }
  /** Replace lines a..b (inclusive) of script si with newLines (strings). Returns line-count delta. */
  function applyEdit(si, a, b, newLines) {
    const sc = S.scripts[si], old = sc.lines.slice(a, b + 1);
    if (newLines.length === old.length) {
      applyOps(old.map((l, j) => ({ l, si, from: l.t, to: newLines[j] }))); return 0;
    }
    let p = 0; while (p < old.length && p < newLines.length && old[p].t === newLines[p]) p++;
    let q = 0; while (q < old.length - p && q < newLines.length - p && old[old.length - 1 - q].t === newLines[newLines.length - 1 - q]) q++;
    const removed = old.slice(p, old.length - q);
    const inserted = newLines.slice(p, newLines.length - q).map(t => ({ t, o: null }));
    sc.lines.splice(a + p, removed.length, ...inserted); sc.structDirty = true; invalidate([si]);
    pushUndo({ type: 'splice', si, at: a + p, removed, inserted });
    return newLines.length - old.length;
  }

  /* ---------- search / feed ---------- */
  function runSearch() {
    F.err = ''; F.excluded = new Set();
    const hasQ = F.q.length > 0;
    F.matcher = hasQ ? MK.makeMatcher({ query: F.q, mode: F.mode, whole: F.whole, matchCase: F.matchCase }) : null;
    if (hasQ && !F.matcher.valid) F.err = F.matcher.error || 'Invalid search';
    const allowed = SCOPE_OF.map(s => !!F.scope[s]);
    const out = []; let ml = 0, mc = 0;
    if (!(hasQ && !F.matcher.valid)) {
      for (let si = 0; si < S.scripts.length; si++) {
        if (F.file >= 0 && F.file !== si) continue;
        const sc = S.scripts[si], kinds = MK.kindsOf(sc), L = sc.lines; let cur = null;
        for (let i = 0; i < L.length; i++) {
          const k = kinds[i];
          if (F.speaker) { if (k === K.NAME) cur = L[i].t.slice(1, -1); else if (k !== K.TEXT) cur = null; }
          if (!allowed[k]) continue;
          if (F.speaker && !((k === K.TEXT || k === K.NAME) && cur === F.speaker)) continue;
          if (hasQ) { const r = F.matcher.find(L[i].t); if (!r.length) continue; mc += r.length; ml++; }
          out.push(si, i);
        }
      }
    }
    F.items = out; F.matchLines = ml; F.matchCount = mc;
  }
  const nItems = () => F.items.length >> 1;
  function lowerBound(si, i) {
    let lo = 0, hi = nItems();
    while (lo < hi) { const m = (lo + hi) >> 1, s = F.items[2 * m], l = F.items[2 * m + 1]; if (s < si || (s === si && l < i)) lo = m + 1; else hi = m; }
    return lo;
  }
  function rowHTML(si, i, withHead) {
    const sc = S.scripts[si], l = sc.lines[i], k = MK.kindsOf(sc)[i], kn = KIND_NAMES[k];
    let h = withHead ? '<div class="shead">' + esc(sc.name) + ' <small>' + sc.lines.length + ' lines</small></div>' : '';
    const ranges = F.matcher && F.matcher.valid ? F.matcher.find(l.t) : [];
    let spk = ''; if (k === K.TEXT) { const n = MK.speakerOf(sc, i); if (n) spk = '<span class="spk">' + esc(n) + '</span>'; }
    const txt = l.t === '' ? '<span class="dim">(empty line)</span>' : bodyHL(l.t, ranges);
    let extra = '';
    if (F.replaceMode && ranges.length) {
      const r = F.matcher.replace(l.t, F.rep);
      extra = '<div class="after">→ ' + esc(r === null ? l.t : r) + '</div><div class="ractions"><label><input type="checkbox" class="chk" ' + (F.excluded.has(l) ? '' : 'checked') + '> include</label><button class="rbtn">Replace in this line</button></div>';
    }
    return h + '<div class="row k-' + kn + (isMod(l) ? ' mod' : '') + '" data-s="' + si + '" data-i="' + i + '"><div class="meta"><span class="id">' + esc(idOf(si, i)) + '</span><span class="kd">' + KIND_LABEL[kn] + '</span>' + spk + (isMod(l) ? '<span>● edited</span>' : '') + '</div><div class="txt">' + txt + '</div>' + extra + '</div>';
  }
  function rowsHTML(from, to) {
    let h = '', prev = from > 0 ? F.items[2 * (from - 1)] : -1;
    for (let n = from; n < to; n++) { const si = F.items[2 * n]; h += rowHTML(si, F.items[2 * n + 1], si !== prev || n === from); prev = si; }
    return h;
  }
  function renderFeed(start) {
    const el = $('#feed'); F.start = Math.max(0, start || 0); F.end = Math.min(nItems(), F.start + PAGE);
    let h = '';
    if (!S.loaded) h = '<div class="card"><h4>No project loaded</h4><div class="ctx">Open the <b>.mkh</b> and <b>.mkp</b> files from the Project tab.</div><button class="btn primary" onclick="document.querySelector(\'[data-tab=project]\').click()">Go to Project</button></div>';
    else if (!nItems()) h = '<div class="card"><div class="ctx">' + (F.err ? esc(F.err) : 'No lines match.') + '</div></div>';
    else {
      if (F.start > 0) h += '<button class="btn more" data-more="prev">▲ Load earlier (' + F.start.toLocaleString() + ' above)</button>';
      h += rowsHTML(F.start, F.end);
      if (F.end < nItems()) h += '<div id="endmark" class="hint" style="text-align:center;padding:12px">Scroll for more…</div>';
    }
    el.innerHTML = h; el.scrollTop = 0; renderStat();
  }
  function renderStat() {
    const n = nItems();
    let s = '<span>' + n.toLocaleString() + ' line' + (n === 1 ? '' : 's') + (F.q && F.matcher && F.matcher.valid ? ' · ' + F.matchCount.toLocaleString() + ' match' + (F.matchCount === 1 ? '' : 'es') : '') + '</span>';
    if (F.err) s += '<span class="err">' + esc(F.err) + '</span>';
    else if (F.replaceMode && F.q) s += '<span>' + Math.max(0, F.matchLines - F.excluded.size).toLocaleString() + ' to replace</span>';
    $('#stat').innerHTML = s;
    const ra = $('#repAll'); const cnt = Math.max(0, F.matchLines - F.excluded.size);
    ra.textContent = 'Replace all (' + cnt.toLocaleString() + ')'; ra.disabled = !cnt;
  }
  function extendFeed() {
    const el = $('#feed'); if (F.end >= nItems()) return;
    const to = Math.min(nItems(), F.end + PAGE), em = $('#endmark'); if (em) em.remove();
    el.insertAdjacentHTML('beforeend', rowsHTML(F.end, to) + (to < nItems() ? '<div id="endmark" class="hint" style="text-align:center;padding:12px">Scroll for more…</div>' : ''));
    F.end = to;
  }
  function loadEarlier() {
    const el = $('#feed'), from = Math.max(0, F.start - PAGE), oldH = el.scrollHeight, oldT = el.scrollTop;
    const btn = el.querySelector('[data-more=prev]'); if (btn) btn.remove();
    el.insertAdjacentHTML('afterbegin', (from > 0 ? '<button class="btn more" data-more="prev">▲ Load earlier (' + from.toLocaleString() + ' above)</button>' : '') + rowsHTML(from, F.start));
    F.start = from; el.scrollTop = oldT + (el.scrollHeight - oldH);
  }
  function updateRow(si, i) {
    const old = document.querySelector('#feed .row[data-s="' + si + '"][data-i="' + i + '"]'); if (!old) return;
    const t = document.createElement('div'); t.innerHTML = rowHTML(si, i, false); old.replaceWith(t.firstElementChild);
  }
  function firstVisible() {
    const el = $('#feed'), top = el.getBoundingClientRect().top;
    for (const r of el.querySelectorAll('.row')) if (r.getBoundingClientRect().bottom > top) return [+r.dataset.s, +r.dataset.i];
    return null;
  }
  /** re-run search, keep roughly the same place in the list */
  function refreshFeed(anchor) {
    anchor = anchor || firstVisible(); runSearch();
    renderFeed(anchor ? Math.max(0, lowerBound(anchor[0], anchor[1]) - 2) : 0);
  }
  function refreshAll() {
    refreshFeed(); fillSelects(); updateProjInfo();
    const t = currentTab(); if (t === 'choices') renderChoices(); if (t === 'names') renderNames(); if (t === 'project') renderProject();
  }
  function gotoLine(si, i) {
    const k = MK.kindsOf(S.scripts[si])[i], sc = SCOPE_OF[k];
    F.q = ''; $('#q').value = ''; F.speaker = ''; F.file = -1; F.scope[sc] = true;
    syncPanel(); switchTab('feed'); runSearch();
    renderFeed(Math.max(0, lowerBound(si, i) - 3));
    const r = document.querySelector('#feed .row[data-s="' + si + '"][data-i="' + i + '"]');
    if (r) { r.scrollIntoView({ block: 'center' }); r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 1800); }
  }
  function parseGoto(v) {
    v = v.trim(); if (!v) return null; let name = '', num = NaN;
    const m = v.match(/^(.*?)[:#\s]+(\d+)$/); if (m) { name = m[1].trim(); num = +m[2]; } else if (/^\d+$/.test(v)) { num = +v; } else name = v;
    let si = F.file >= 0 ? F.file : 0;
    if (name) { const n = name.toLowerCase().replace(/\.src$/, ''); si = S.scripts.findIndex(s => s.base.toLowerCase() === n); if (si < 0) si = S.scripts.findIndex(s => s.base.toLowerCase().includes(n)); if (si < 0) return null; }
    const len = S.scripts[si].lines.length; const i = isNaN(num) ? 0 : Math.min(Math.max(num, 1), len) - 1;
    return [si, i];
  }

  /* ---------- replace ---------- */
  function collectReplaceOps() {
    const ops = []; let occ = 0, scripts = new Set();
    for (let n = 0; n < nItems(); n++) {
      const si = F.items[2 * n], i = F.items[2 * n + 1], l = S.scripts[si].lines[i];
      if (F.excluded.has(l)) continue;
      const r = F.matcher.replace(l.t, F.rep); if (r === null || r === l.t) continue;
      occ += F.matcher.find(l.t).length; ops.push({ l, si, from: l.t, to: r }); scripts.add(si);
    }
    return { ops, occ, scripts: scripts.size };
  }
  function replaceAll() {
    if (!F.matcher || !F.matcher.valid) return toast('Enter something to search for first');
    const { ops, occ, scripts } = collectReplaceOps(); if (!ops.length) return toast('Nothing would change');
    const ex = ops.slice(0, 3).map(o => '<div class="ex"><s>' + esc(o.from) + '</s><br><b>' + esc(o.to) + '</b></div>').join('');
    modal({ title: 'Replace ' + occ.toLocaleString() + ' occurrence' + (occ === 1 ? '' : 's') + '?',
      html: '<div>' + ops.length.toLocaleString() + ' line(s) in ' + scripts + ' script(s) will change.<br><span class="hint">Mode: ' + F.mode + (F.whole ? ' · whole line' : '') + '. You can undo this afterwards.</span></div>' + ex,
      actions: [{ label: 'Cancel' }, { label: 'Replace', cls: 'primary', fn: () => { const n = applyOps(ops); refreshFeed(); toast('Replaced in ' + n.toLocaleString() + ' line(s)', 'Undo', doUndo, 7000); updateProjInfo(); } }] });
  }
  function replaceOne(si, i) {
    const l = S.scripts[si].lines[i], r = F.matcher.replace(l.t, F.rep); if (r === null || r === l.t) return;
    F.excluded.delete(l); F.matchCount = Math.max(0, F.matchCount - F.matcher.find(l.t).length); applyOps([{ l, si, from: l.t, to: r }]); F.matchLines = Math.max(0, F.matchLines - 1);
    if (F.matcher.find(r).length) { F.matchLines++; F.matchCount += F.matcher.find(r).length; }
    // the line no longer matches (usually): drop it from the visible list
    const row = document.querySelector('#feed .row[data-s="' + si + '"][data-i="' + i + '"]');
    const still = F.matcher.find(l.t).length > 0;
    if (!still) { for (let n = 0; n < nItems(); n++) if (F.items[2 * n] === si && F.items[2 * n + 1] === i) { F.items.splice(2 * n, 2); if (n < F.end) F.end--; break; } if (row) row.remove(); } else updateRow(si, i);
    renderStat(); toast('Line ' + idOf(si, i) + ' replaced', 'Undo', doUndo);
  }

  /* ---------- line editor sheet ---------- */
  const E = { si: 0, a: 0, b: 0, k: 0 };
  function openEditor(si, i) {
    const sc = S.scripts[si], k = MK.kindsOf(sc)[i]; E.si = si; E.k = k;
    if (k === K.TEXT) [E.a, E.b] = MK.textBlock(sc, i); else { E.a = E.b = i; }
    const lines = sc.lines.slice(E.a, E.b + 1).map(l => l.t);
    $('#shId').textContent = idOf(si, E.a) + (E.b > E.a ? '–' + (E.b + 1) : '');
    $('#shKind').textContent = KIND_LABEL[KIND_NAMES[k]];
    const spk = MK.speakerOf(sc, i); $('#shSpk').textContent = spk || ''; $('#shSpk').hidden = !spk;
    const ta = $('#shText');
    ta.value = k === K.NAME ? lines[0].slice(1, -1) : lines.join('\n'); ta.rows = Math.max(3, lines.length + 1);
    $('#shHint').textContent = k === K.TEXT ? 'Each line break is a separate script line (the engine wraps text by hand). Add or remove lines freely.'
      : k === K.NAME ? 'Speaker name (the 【 】 brackets are added automatically). Use the Names tab to rename everywhere.' : 'Raw script line — edit carefully.';
    $('#shF').value = F.q; $('#shR').value = F.rep;
    $('#shRevert').disabled = !sc.lines.slice(E.a, E.b + 1).some(l => isMod(l));
    $('#sheetWrap').hidden = false; setTimeout(() => ta.focus(), 50);
  }
  function closeEditor() { $('#sheetWrap').hidden = true; }
  function saveEditor(goNext) {
    const sc = S.scripts[E.si], v = $('#shText').value; let nl;
    if (E.k === K.NAME) {
      const nm = v.trim(); if (!nm || /[【】\r\n]/.test(nm)) return toast('Name must not be empty or contain 【 】');
      nl = ['【' + nm + '】'];
    } else if (E.k === K.TEXT) {
      nl = v.split(/\r?\n/);
      if (v === '') { return modal({ title: 'Delete these lines?', html: 'The text is empty. This removes ' + (E.b - E.a + 1) + ' line(s) from the script.', actions: [{ label: 'Cancel' }, { label: 'Delete', cls: 'danger', fn: () => { nl = []; commit(nl, goNext); } }] }); }
      const badLine = nl.find(t => /^[#;]/.test(t) || t.trim() === '*');
      if (badLine !== undefined) return toast('Text lines must not start with # or ; and can’t be just *');
    } else nl = [v.replace(/[\r\n]+/g, ' ')];
    commit(nl, goNext);
  }
  function commit(nl, goNext) {
    const { si, a, b } = E; let nextC = null;
    if (goNext) { const p = lowerBound(si, b + 1); if (p < nItems()) nextC = [F.items[2 * p], F.items[2 * p + 1]]; }
    const delta = applyEdit(si, a, b, nl);
    closeEditor();
    if (delta !== 0) { if (nextC && nextC[0] === si) nextC[1] += delta; refreshFeed([si, a]); } else { for (let i = a; i <= b; i++) updateRow(si, i); }
    updateProjInfo();
    if (nextC) { setTimeout(() => { openEditor(nextC[0], nextC[1]); const r = document.querySelector('#feed .row[data-s="' + nextC[0] + '"][data-i="' + nextC[1] + '"]'); if (r) r.scrollIntoView({ block: 'center' }); }, 60); }
    else toast('Saved ' + idOf(si, a), 'Undo', doUndo);
  }
  function revertEditor() {
    const sc = S.scripts[E.si], ls = sc.lines.slice(E.a, E.b + 1);
    const orig = ls.filter(l => l.o !== null);
    if (ls.some(l => l.o === null)) { $('#shText').value = orig.map(l => l.o).join('\n'); }
    else $('#shText').value = ls.map(l => E.k === K.NAME ? l.o.slice(1, -1) : l.o).join('\n');
    toast('Text reset to the original — press Save to apply');
  }
  function sheetReplace() {
    const m = MK.makeMatcher({ query: $('#shF').value, mode: F.mode, matchCase: F.matchCase });
    if (!m.valid) return toast(m.error || 'Enter text to find');
    const ta = $('#shText'), r = m.replace(ta.value, $('#shR').value);
    if (r === null) return toast('No match in this text'); ta.value = r; toast('Replaced — press Save to apply');
  }

  /* ---------- choices ---------- */
  function renderChoices() {
    const box = $('#choices'), f = $('#cq').value.trim().toLowerCase(); let h = '', sels = 0, links = 0, hl = '';
    for (let si = 0; si < S.scripts.length; si++) {
      const sc = S.scripts[si], k = MK.kindsOf(sc);
      for (let i = 0; i < k.length; i++) {
        if (k[i] === K.SELECT) {
          const p = MK.parseSelect(sc, i);
          if (f && !(sc.base.toLowerCase().includes(f) || p.opts.some(o => o.text.toLowerCase().includes(f)) || p.context.toLowerCase().includes(f))) continue;
          sels++;
          h += '<div class="card"><h4><button class="link" data-goto="' + si + ',' + i + '">' + esc(idOf(si, i)) + '</button> · choice</h4><div class="ctx">' + esc(p.context || '(no text before the choice)') + '</div>';
          p.opts.forEach((o, j) => {
            h += '<div class="opt"><div class="meta"><span class="id">' + (o.idx >= 0 ? esc(idOf(si, o.idx)) : '—') + '</span><span>option ' + (j + 1) + '</span></div>' +
              '<input data-act="opt" data-s="' + si + '" data-i="' + o.idx + '" value="' + esc(o.text) + '">' +
              '<div class="lab"><span>label</span><input data-act="label" data-s="' + si + '" data-sel="' + i + '" data-j="' + j + '" value="' + esc(o.label) + '">' +
              (o.nextLine >= 0 ? '<span>→ jump</span><input list="scriptList" data-act="next" data-s="' + si + '" data-i="' + o.nextLine + '" value="' + esc(o.target) + '">'
                : '<span>→</span><span>' + (o.labelLine >= 0 ? 'continues <button class="link" data-goto="' + si + ',' + o.labelLine + '">' + esc(idOf(si, o.labelLine)) + '</button>' : 'label not found') + '</span>') + '</div></div>';
          });
          h += '</div>';
        } else if (k[i] === K.NEXT && !(i > 0 && k[i - 1] === K.LABEL)) {
          const t = sc.lines[i].t.trim().split(/\s+/)[1] || '';
          if (f && !(sc.base.toLowerCase().includes(f) || t.toLowerCase().includes(f))) continue;
          links++;
          hl += '<div class="card"><div class="meta"><button class="link" data-goto="' + si + ',' + i + '">' + esc(idOf(si, i)) + '</button><span>chapter jump</span></div><div class="lab" style="display:grid;grid-template-columns:auto 1fr;gap:8px;align-items:center;margin-top:4px"><span class="hint">goes to</span><input list="scriptList" data-act="next" data-s="' + si + '" data-i="' + i + '" value="' + esc(t) + '"></div></div>';
        }
      }
    }
    box.innerHTML = '<h2>Choices (' + sels + ')</h2>' + (h || '<div class="hint">None found.</div>') + '<h2>Chapter jumps (' + links + ')</h2><div class="hint">Where a script ends and which script comes next.</div>' + (hl || '<div class="hint">None found.</div>');
  }
  function choicesChange(e) {
    const t = e.target, act = t.dataset.act; if (!act) return;
    const si = +t.dataset.s, sc = S.scripts[si], v = t.value.trim();
    if (act === 'opt') { const l = sc.lines[+t.dataset.i]; if (applyOps([{ l, si, from: l.t, to: t.value.replace(/[\r\n]+/g, ' ') }])) toast('Option text saved', 'Undo', doUndo); }
    else if (act === 'next') { const l = sc.lines[+t.dataset.i]; if (!v || /\s/.test(v)) { t.value = l.t.trim().split(/\s+/)[1] || ''; return toast('Target must be a single script name'); } if (applyOps([{ l, si, from: l.t, to: '#next ' + v }])) toast('Jump target saved', 'Undo', doUndo); }
    else if (act === 'label') {
      if (!v || /\s/.test(v)) { renderChoices(); return toast('Label must be a single word'); }
      const sel = +t.dataset.sel, j = +t.dataset.j, p = MK.parseSelect(sc, sel), o = p.opts[j]; if (v === o.label) return;
      if (p.labels.includes(v)) { renderChoices(); return toast('That label is already used in this choice'); }
      const sl = sc.lines[sel], toks = sl.t.trim().split(/\s+/); toks[1 + j] = v; const ops = [{ l: sl, si, from: sl.t, to: toks.join(' ') }];
      if (o.labelLine >= 0) { const ll = sc.lines[o.labelLine]; ops.push({ l: ll, si, from: ll.t, to: '#label ' + v }); }
      applyOps(ops); toast('Label renamed', 'Undo', doUndo);
    }
  }

  /* ---------- names ---------- */
  function renderNames() {
    const f = $('#nq').value.trim().toLowerCase(), m = MK.collectNames(S.scripts);
    const arr = [...m].filter(([n]) => !f || n.toLowerCase().includes(f)).sort((a, b) => b[1].count - a[1].count);
    $('#names').innerHTML = '<div class="hint" style="padding:2px 4px 6px">' + arr.length + ' speaker names. Tap one to rename it everywhere.</div>' + arr.map(([n, e]) =>
      '<div class="nrow" data-name="' + esc(n) + '"><div><b>' + esc(n) + '</b><br><small>' + e.count.toLocaleString() + ' lines · ' + e.scripts.size + ' scripts</small></div><span class="hint">✎</span></div>').join('');
  }
  function renameDialog(name) {
    const m = MK.collectNames(S.scripts), e = m.get(name); if (!e) return;
    modal({ title: 'Rename “' + name + '”', focus: true,
      html: '<div class="hint">' + e.count + ' name tags in ' + e.scripts.size + ' scripts. If the new name already exists, the two are merged.</div><input id="newName" value="' + esc(name) + '" style="margin-top:8px">',
      actions: [{ label: 'Cancel' }, { label: 'Show lines', fn: () => { F.speaker = name; syncPanel(); switchTab('feed'); refreshFeed([0, 0]); } },
        { label: 'Rename all', cls: 'primary', fn: (mm) => {
          const nn = mm.querySelector('#newName').value.trim(); if (!nn || /[【】]/.test(nn)) { toast('Invalid name'); return false; } if (nn === name) return;
          const ops = []; S.scripts.forEach((sc, si) => { const k = MK.kindsOf(sc); for (let i = 0; i < k.length; i++) if (k[i] === K.NAME && sc.lines[i].t === '【' + name + '】') ops.push({ l: sc.lines[i], si, from: sc.lines[i].t, to: '【' + nn + '】' }); });
          const n = applyOps(ops); refreshAll(); toast('Renamed in ' + n.toLocaleString() + ' lines', 'Undo', doUndo, 7000);
        } }] });
  }

  /* ---------- project / save / draft ---------- */
  function stats() {
    let lines = 0, mod = 0, modS = 0, text = 0, names = 0;
    for (const sc of S.scripts) { lines += sc.lines.length; let m = 0; for (const l of sc.lines) if (isMod(l)) m++; if (m || sc.lines.length !== sc.origCount) modS++; mod += m; const k = MK.kindsOf(sc); for (let i = 0; i < k.length; i++) { if (k[i] === K.TEXT) text++; else if (k[i] === K.NAME) names++; } }
    return { lines, mod, modS, text, names };
  }
  function updateProjInfo() {
    if (!S.loaded) { $('#projInfo').textContent = 'no project'; return; }
    let mod = 0; for (const sc of S.scripts) for (const l of sc.lines) if (l.o !== l.t) mod++;
    $('#projInfo').textContent = S.scripts.length + ' scripts' + (mod ? ' · ' + mod.toLocaleString() + ' edited' : '');
  }
  function renderProject() {
    let h = '<div class="card"><h4>Project</h4>';
    if (S.loaded) {
      const st = stats();
      h += '<div class="kv"><span>Files</span><span>' + esc((S.src.mkhName || 'script.mkh') + ' + ' + (S.src.mkpName || 'script.mkp')) + '</span><span>Scripts</span><span>' + S.scripts.length + '</span><span>Lines</span><span>' + st.lines.toLocaleString() + '</span><span>Dialogue lines</span><span>' + st.text.toLocaleString() + '</span><span>Name tags</span><span>' + st.names.toLocaleString() + '</span><span>Edited lines</span><span>' + st.mod.toLocaleString() + ' (' + st.modS + ' scripts)</span></div>';
    } else h += '<div class="hint">Select both files of the pair: <b>script.mkh</b> (index) and <b>script.mkp</b> (data).</div>';
    h += '<div class="btnrow"><button class="btn primary" id="openBtn">' + (S.loaded ? 'Open another project…' : 'Open .mkh + .mkp…') + '</button></div></div>';
    if (S.loaded) {
      h += '<div class="card"><h4>Save</h4><div class="hint">“Save” writes both files back where you opened them (' + (NA ? 'overwrite' : 'download') + '). Keep a copy of the originals.</div><div class="btnrow"><button class="btn primary" id="saveBtn">Save</button><button class="btn" id="saveAsBtn">Save as…</button></div><div class="btnrow"><button class="btn" id="encBtn">Check characters</button></div><div id="encOut"></div></div>';
    }
    h += '<div class="card"><h4>Appearance</h4><div class="btnrow"><button class="btn" id="fsDn">A−</button><button class="btn" id="fsUp">A+</button><button class="btn" id="thAuto">Auto</button><button class="btn" id="thLight">Light</button><button class="btn" id="thDark">Dark</button></div></div>';
    $('#project').innerHTML = h;
  }
  function checkEncoding(silent) {
    const bad = [];
    S.scripts.forEach((sc, si) => sc.lines.forEach((l, i) => { if (isMod(l)) { const c = MK.unencodableChars(l.t, S.encoding); if (c.length) bad.push([si, i, c]); } }));
    if (!silent) {
      const out = $('#encOut'); if (!out) return bad;
      out.innerHTML = bad.length ? '<div class="hint" style="color:var(--bad)">' + bad.length + ' edited line(s) contain characters the game format cannot store:</div>' + bad.slice(0, 40).map(b => '<div class="ex"><button class="link" data-goto="' + b[0] + ',' + b[1] + '">' + esc(idOf(b[0], b[1])) + '</button> ' + esc(b[2].join(' ')) + '</div>').join('') : '<div class="hint" style="color:var(--ok)">' + (S.encoding === 'utf-8' ? 'Archive text is UTF-8: all characters can be stored.' : 'All edited lines are Shift-JIS (CP932) compatible.') + '</div>';
    }
    return bad;
  }
  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 30000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 30000)); return btoa(s); };
  let pendingSaveAs = null;
  function nativeWrite(bytes, uri, name) {
    return new Promise((resolve, reject) => {
      NA.stashReset(); const C = 60000; for (let i = 0; i < bytes.length; i += C) NA.stashChunk(b64(bytes.subarray(i, i + C)));
      if (uri) { const r = String(NA.writeStash(uri)); r === 'OK' ? resolve(uri) : reject(new Error(r)); }
      else { pendingSaveAs = { resolve, reject }; NA.saveAs(name); }
    });
  }
  async function doSave(saveAs) {
    if (!S.loaded) return;
    const bad = checkEncoding(true);
    if (bad.length) {
      const ok = await new Promise(res => modal({ title: 'Unsupported characters', html: bad.length + ' edited line(s) contain characters outside Shift-JIS (CP932), e.g. <b>' + esc(bad[0][2].join(' ')) + '</b> in ' + esc(idOf(bad[0][0], bad[0][1])) + '. They will be saved as “?”.', actions: [{ label: 'Cancel', fn: () => res(false) }, { label: 'Save anyway', cls: 'danger', fn: () => res(true) }] }));
      if (!ok) return;
    }
    if (NA && !saveAs && S.src.mkhUri && !S.overwriteOk) {
      const ok = await new Promise(res => modal({ title: 'Overwrite original files?', html: 'This replaces <b>' + esc(S.src.mkhName) + '</b> and <b>' + esc(S.src.mkpName) + '</b> with your edited version.', actions: [{ label: 'Cancel', fn: () => res(false) }, { label: 'Overwrite', cls: 'primary', fn: () => res(true) }] }));
      if (!ok) return; S.overwriteOk = true;
    }
    try {
      busy('Encoding scripts…'); await tick();
      const out = MK.buildArchive(S.scripts.map(s => ({ name: s.name, text: s.lines.map(l => l.t).join('\r\n') })), S.header, S.encoding);
      S.header = out.mkh.slice(0, 32);
      if (NA) {
        const toUri = !saveAs && S.src.mkhUri ? S.src : {};
        busy('Writing ' + (S.src.mkhName || 'script.mkh') + '…'); await tick();
        const u1 = await nativeWrite(out.mkh, toUri.mkhUri, S.src.mkhName || 'script.mkh');
        busy('Writing ' + (S.src.mkpName || 'script.mkp') + '…'); await tick();
        const u2 = await nativeWrite(out.mkp, toUri.mkpUri, S.src.mkpName || 'script.mkp');
        S.src.mkhUri = u1; S.src.mkpUri = u2;
      } else {
        for (const [bytes, nm] of [[out.mkh, S.src.mkhName || 'script.mkh'], [out.mkp, S.src.mkpName || 'script.mkp']]) {
          const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes])); a.download = nm; document.body.appendChild(a); a.click(); a.remove(); await tick(); await tick();
        }
      }
      S.scripts.forEach(sc => { sc.lines.forEach(l => { l.o = l.t; }); sc.structDirty = false; sc.origCount = sc.lines.length; });
      draftDel(); refreshAll(); toast('Saved ✔  (' + (out.mkp.length / 1048576).toFixed(1) + ' MB)');
    } catch (e) { toast('Save failed: ' + (e && e.message || e), null, null, 9000); }
    finally { busy(''); }
  }

  /* draft autosave (IndexedDB) so work survives the app being killed */
  const idb = () => new Promise((res, rej) => { try { const r = indexedDB.open('mkp-editor', 1); r.onupgradeneeded = () => r.result.createObjectStore('d'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
  async function idbOp(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('d', mode), rq = fn(tx.objectStore('d')); tx.oncomplete = () => res(rq && rq.result); tx.onerror = () => rej(tx.error); }); }
  const draftDel = () => idbOp('readwrite', s => s.delete('draft')).catch(() => { });
  const draftGet = () => idbOp('readonly', s => s.get('draft')).catch(() => null);
  let draftTimer = null; function scheduleDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 2000); }
  async function saveDraft() {
    if (!S.loaded) return; const d = { fp: S.fp, scripts: {} }; let any = false;
    for (const sc of S.scripts) if (sc.structDirty || sc.lines.some(isMod)) { d.scripts[sc.name] = sc.lines.map(l => l.o === l.t ? l.t : [l.t, l.o]); any = true; }
    try { if (any) await idbOp('readwrite', s => s.put(d, 'draft')); else await draftDel(); } catch (e) { }
  }
  function restoreDraft(d) {
    for (const sc of S.scripts) { const arr = d.scripts[sc.name]; if (!arr) continue; sc.lines = arr.map(x => typeof x === 'string' ? { t: x, o: x } : { t: x[0], o: x[1] }); sc.kinds = null; sc.structDirty = true; }
  }

  /* ---------- loading ---------- */
  async function loadProject(files) {
    try {
      const mkh = files.find(f => /\.mkh$/i.test(f.name)), mkp = files.find(f => /\.mkp$/i.test(f.name));
      if (!mkh || !mkp) throw new Error('Please select BOTH files: the .mkh index and the .mkp data file.');
      busy('Parsing archive…'); await tick();
      const arc = MK.parseArchive(mkh.bytes, mkp.bytes);
      busy('Decoding ' + arc.scripts.length + ' scripts…'); await tick();
      S.scripts = arc.scripts.map(s => MK.makeScript(s.name, s.bytes, arc.encoding)); S.header = arc.header; S.encoding = arc.encoding;
      S.scripts.forEach(MK.computeKinds);
      S.src = { mkhName: mkh.name, mkpName: mkp.name, mkhUri: mkh.uri, mkpUri: mkp.uri }; S.overwriteOk = false;
      S.fp = mkh.bytes.length + ':' + mkp.bytes.length + ':' + S.scripts.length + ':' + Array.from(mkh.bytes.subarray(32, 96)).join(',');
      S.undo = []; S.loaded = true; updateUndo();
      busy(''); const d = await draftGet();
      if (d && d.fp === S.fp && Object.keys(d.scripts).length) {
        await new Promise(res => modal({ title: 'Restore unsaved edits?', html: 'Unsaved edits to ' + Object.keys(d.scripts).length + ' script(s) from an earlier session were found for this project.', actions: [{ label: 'Discard', fn: () => { draftDel(); res(); } }, { label: 'Restore', cls: 'primary', fn: () => { restoreDraft(d); res(); } }] }));
      }
      F.q = ''; $('#q').value = ''; F.file = -1; F.speaker = '';
      $('#scriptList').innerHTML = S.scripts.map(s => '<option value="' + esc(s.base) + '">').join('');
      fillSelects(); syncPanel(); runSearch(); renderFeed(0); updateProjInfo(); switchTab('feed');
      toast('Loaded ' + S.scripts.length + ' scripts');
    } catch (e) { toast(e.message || String(e), null, null, 8000); }
    finally { busy(''); }
  }
  function fillSelects() {
    const fs = $('#fsel'), ss = $('#ssel'), fv = F.file, sv = F.speaker;
    fs.innerHTML = '<option value="-1">All scripts</option>' + S.scripts.map((s, i) => '<option value="' + i + '">' + esc(s.base) + '</option>').join('');
    fs.value = String(fv);
    const names = [...MK.collectNames(S.scripts)].sort((a, b) => b[1].count - a[1].count);
    ss.innerHTML = '<option value="">All speakers</option>' + names.map(([n, e]) => '<option value="' + esc(n) + '">' + esc(n) + ' (' + e.count + ')</option>').join('');
    ss.value = sv;
  }
  function syncPanel() {
    $$('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === F.mode));
    $('#wholeChip').classList.toggle('on', F.whole); $('#caseChip').classList.toggle('on', F.matchCase); $('#caseChip').hidden = F.mode !== 'regex';
    $$('[data-scope]').forEach(b => b.classList.toggle('on', !!F.scope[b.dataset.scope]));
    $('#modeHint').textContent = { exact: 'Exact: literal text, case-sensitive.', loose: 'Loose: ignores case, full/half-width and hiragana/katakana.', regex: 'Regex: JavaScript syntax; use $1, $2 in the replacement.' }[F.mode];
    $('#fsel').value = String(F.file); $('#ssel').value = F.speaker; $('#repBox').hidden = !F.replaceMode; $('#repToggle').classList.toggle('on', F.replaceMode);
  }

  /* ---------- tabs / nav ---------- */
  const currentTab = () => (document.querySelector('nav#tabs button.on') || {}).dataset.tab;
  function switchTab(t) {
    $$('nav#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'v-' + t));
    if (t === 'choices') renderChoices(); if (t === 'names') renderNames(); if (t === 'project') renderProject();
  }
  window.__back = function () {
    if (!$('#modalWrap').hidden) { closeModal(); return true; }
    if (!$('#sheetWrap').hidden) { closeEditor(); return true; }
    if (!$('#panel').hidden) { $('#panel').hidden = true; return true; }
    if (currentTab() !== 'feed') { switchTab('feed'); return true; }
    return false;
  };

  /* native callbacks */
  let inFile = null, inFiles = [];
  window.NativeIO = {
    fileBegin(name, uri) { inFile = { name, uri, parts: [] }; busy('Reading ' + name + '…'); },
    fileChunk(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); inFile.parts.push(u); },
    fileEnd() { let n = 0; inFile.parts.forEach(p => n += p.length); const all = new Uint8Array(n); let o = 0; inFile.parts.forEach(p => { all.set(p, o); o += p.length; }); inFiles.push({ name: inFile.name, uri: inFile.uri, bytes: all }); inFile = null; },
    allDone() { const f = inFiles; inFiles = []; loadProject(f); },
    cancelled() { busy(''); },
    error(m) { busy(''); toast('File error: ' + m, null, null, 8000); },
    saveAsDone(ok, msg, uri) { const p = pendingSaveAs; pendingSaveAs = null; if (p) (ok ? p.resolve(uri) : p.reject(new Error(msg))); }
  };
  function pickFiles() { if (NA) { busy('Opening file picker…'); NA.openFiles(); setTimeout(() => { if (!inFile && !inFiles.length) busy(''); }, 400); } else $('#fin').click(); }

  /* ---------- settings ---------- */
  const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } } };
  function applyFont(px) { document.documentElement.style.setProperty('--fs', px + 'px'); store.set('fs', px); }
  function applyTheme(t) { if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; store.set('theme', t); }

  /* ---------- wiring ---------- */
  function init() {
    applyFont(+store.get('fs') || 16); applyTheme(store.get('theme') || 'auto');
    let qt; $('#q').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { F.q = e.target.value; if (S.loaded) { runSearch(); renderFeed(0); } }, 300); });
    $('#panelBtn').onclick = () => { $('#panel').hidden = !$('#panel').hidden; };
    $$('#modeSeg button').forEach(b => b.onclick = () => { F.mode = b.dataset.mode; syncPanel(); if (S.loaded) { runSearch(); renderFeed(0); } });
    $('#wholeChip').onclick = () => { F.whole = !F.whole; syncPanel(); if (S.loaded) { runSearch(); renderFeed(0); } };
    $('#caseChip').onclick = () => { F.matchCase = !F.matchCase; syncPanel(); if (S.loaded) { runSearch(); renderFeed(0); } };
    $$('[data-scope]').forEach(b => b.onclick = () => { F.scope[b.dataset.scope] = !F.scope[b.dataset.scope]; syncPanel(); if (S.loaded) { runSearch(); renderFeed(0); } });
    $('#fsel').onchange = e => { F.file = +e.target.value; if (S.loaded) { runSearch(); renderFeed(0); } };
    $('#ssel').onchange = e => { F.speaker = e.target.value; if (S.loaded) { runSearch(); renderFeed(0); } };
    $('#gotoBtn').onclick = () => { const r = parseGoto($('#goto').value); if (!r) return toast('No such script/line'); $('#panel').hidden = true; gotoLine(r[0], r[1]); };
    $('#goto').addEventListener('keydown', e => { if (e.key === 'Enter') $('#gotoBtn').click(); });
    $('#repToggle').onclick = () => { F.replaceMode = !F.replaceMode; syncPanel(); if (S.loaded) renderFeed(Math.max(0, F.start)); };
    let rt; $('#rep').addEventListener('input', e => { F.rep = e.target.value; clearTimeout(rt); rt = setTimeout(() => { if (S.loaded) { const st = F.start; renderFeed(st); } }, 250); });
    $('#repAll').onclick = replaceAll;
    $('#undoBtn').onclick = doUndo;

    const feed = $('#feed');
    feed.addEventListener('scroll', () => { if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 700) extendFeed(); }, { passive: true });
    feed.addEventListener('click', e => {
      const t = e.target, row = t.closest('.row');
      if (t.closest('[data-more]')) return loadEarlier();
      if (!row) return; const si = +row.dataset.s, i = +row.dataset.i;
      if (t.classList.contains('chk')) { const l = S.scripts[si].lines[i]; t.checked ? F.excluded.delete(l) : F.excluded.add(l); return renderStat(); }
      if (t.closest('.rbtn')) return replaceOne(si, i);
      if (t.closest('.ractions')) return;
      openEditor(si, i);
    });
    $('#shClose').onclick = closeEditor; $('#sheetScrim').onclick = closeEditor;
    $('#shSave').onclick = () => saveEditor(false); $('#shNext').onclick = () => saveEditor(true);
    $('#shRevert').onclick = revertEditor; $('#shDo').onclick = sheetReplace;

    $$('nav#tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
    $('#cq').addEventListener('input', () => renderChoices()); $('#nq').addEventListener('input', renderNames);
    $('#choices').addEventListener('change', choicesChange);
    document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) { const [s, i] = g.dataset.goto.split(',').map(Number); gotoLine(s, i); } });
    $('#names').addEventListener('click', e => { const r = e.target.closest('.nrow'); if (r) renameDialog(r.dataset.name); });
    $('#project').addEventListener('click', e => {
      const id = e.target.id; if (!id) return;
      if (id === 'openBtn') pickFiles(); else if (id === 'saveBtn') doSave(false); else if (id === 'saveAsBtn') doSave(true); else if (id === 'encBtn') checkEncoding(false);
      else if (id === 'fsDn') { applyFont(Math.max(12, (+store.get('fs') || 16) - 1)); } else if (id === 'fsUp') { applyFont(Math.min(26, (+store.get('fs') || 16) + 1)); }
      else if (id === 'thAuto') applyTheme('auto'); else if (id === 'thLight') applyTheme('light'); else if (id === 'thDark') applyTheme('dark');
    });
    $('#fin').onchange = async e => {
      const fl = [...e.target.files]; e.target.value = ''; if (!fl.length) return; busy('Reading files…');
      const arr = []; for (const f of fl) arr.push({ name: f.name, uri: null, bytes: new Uint8Array(await f.arrayBuffer()) });
      loadProject(arr);
    };
    window.addEventListener('beforeunload', e => { if (S.loaded && S.undo.length) { saveDraft(); } });
    syncPanel(); renderFeed(0); renderProject(); updateUndo();
    window.__MK = { S, F, loadProject, runSearch, renderFeed, gotoLine };   // debugging / tests
  }
  init();
})();
