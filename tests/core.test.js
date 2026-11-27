const fs = require('fs'), path = require('path'), assert = require('assert');
const MK = require('../app/src/main/assets/www/core.js');
const dir = process.argv[2] || '/mnt/user-data/uploads';
const mkh = new Uint8Array(fs.readFileSync(path.join(dir, 'script.mkh')));
const mkp = new Uint8Array(fs.readFileSync(path.join(dir, 'script.mkp')));
let t0 = Date.now();
const arc = MK.parseArchive(mkh, mkp);
const scripts = arc.scripts.map(s => MK.makeScript(s.name, s.bytes, arc.encoding));
console.log('parsed', scripts.length, 'scripts,', scripts.reduce((a, s) => a + s.lines.length, 0), 'lines in', Date.now() - t0, 'ms');
const dump = () => scripts.map(s => ({ name: s.name, text: s.lines.map(l => l.t).join('\r\n') }));
t0 = Date.now();
const out = MK.buildArchive(dump(), arc.header, arc.encoding);
console.log('rebuilt in', Date.now() - t0, 'ms');
assert.ok(Buffer.compare(Buffer.from(out.mkh), Buffer.from(mkh)) === 0, 'MKH differs');
assert.ok(Buffer.compare(Buffer.from(out.mkp), Buffer.from(mkp)) === 0, 'MKP differs');
console.log('OK byte-exact round trip (mkh + mkp)');
if (fs.existsSync('/tmp/cp932_expected.json')) {
  const exp = JSON.parse(fs.readFileSync('/tmp/cp932_expected.json', 'utf8')); let mism = 0;
  for (const [cp, hex] of Object.entries(exp)) {
    const b = Buffer.from(MK.encodeCP932(String.fromCodePoint(+cp)).bytes).toString('hex');
    if (b !== hex) { mism++; if (mism < 8) console.log('mismatch U+' + (+cp).toString(16), 'js', b, 'py', hex); }
  }
  console.log('encoder compared on', Object.keys(exp).length, 'chars, mismatches:', mism);
}
const s0 = scripts[1]; const idx = s0.lines.findIndex(l => l.t === '【葵】'); s0.lines[idx].t = '【アオイ】';
const out2 = MK.buildArchive(dump(), arc.header, arc.encoding);
const arc2 = MK.parseArchive(out2.mkh, out2.mkp);
assert.strictEqual(MK.decodeText(arc2.scripts[1].bytes, arc2.encoding).split('\r\n')[idx], '【アオイ】');
assert.strictEqual(arc2.scripts.length, 115);
console.log('OK edit round trip');
scripts.forEach(MK.computeKinds);
const names = MK.collectNames(scripts); console.log('names', names.size, 'top', [...names].sort((a, b) => b[1].count - a[1].count).slice(0, 3).map(x => x[0] + ':' + x[1].count));
let sel = 0; for (const sc of scripts) sc.kinds.forEach((k, i) => { if (k === MK.K.SELECT) { sel++; const p = MK.parseSelect(sc, i); console.log(sc.base, i + 1, JSON.stringify(p.opts.map(o => [o.text, o.label, o.target])), p.context.slice(0, 25)); } });
assert.strictEqual(sel, 4);
const m1 = MK.makeMatcher({ query: 'abc', mode: 'exact' }); assert.deepStrictEqual(m1.find('xABCabc'), [[4, 7]]);
const m2 = MK.makeMatcher({ query: 'abc', mode: 'loose' }); assert.deepStrictEqual(m2.find('xＡＢＣabc'), [[1, 4], [4, 7]]);
assert.strictEqual(m2.replace('xＡＢＣabc', 'Z'), 'xZZ');
assert.strictEqual(MK.makeMatcher({ query: 'ひらがな', mode: 'loose' }).replace('ヒラガナです', 'X'), 'Xです');
assert.strictEqual(MK.makeMatcher({ query: '(\\d+)-(\\d+)', mode: 'regex' }).replace('a 12-34 b', '$2:$1'), 'a 34:12 b');
const m5 = MK.makeMatcher({ query: '「…」', mode: 'exact', whole: true }); assert.strictEqual(m5.find('「…」').length, 1); assert.strictEqual(m5.find('x「…」').length, 0);
assert.strictEqual(MK.makeMatcher({ query: '$1', mode: 'exact' }).replace('a$1b', '$&'), 'a$&b');
assert.ok(!MK.makeMatcher({ query: '(', mode: 'regex' }).valid);
assert.deepStrictEqual(MK.unencodableChars('abc日本😀я'), ['😀']);
console.log('ALL CORE TESTS PASSED');
