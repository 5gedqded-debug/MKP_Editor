/* Self-contained encoding tests (no external data files needed). */
const assert = require('assert');
const MK = require('../app/src/main/assets/www/core.js');

const build = (texts, enc) => MK.buildArchive(texts.map((text, i) => ({ name: 's' + i + '.src', text })), null, enc);

// UTF-8 (e.g. Russian translation) must be auto-detected and decoded correctly.
const ru = 'Внутри класса было тише,\r\nчем я ожидал.\r\n*';
const u = build([ru, '#wait 3000'], 'utf-8');
const arcU = MK.parseArchive(u.mkh, u.mkp);
assert.strictEqual(arcU.encoding, 'utf-8');
assert.strictEqual(MK.makeScript('s0.src', arcU.scripts[0].bytes, arcU.encoding).lines[0].t, 'Внутри класса было тише,');
const u2 = build(arcU.scripts.map(s => MK.decodeText(s.bytes, arcU.encoding)), arcU.encoding);
assert.ok(Buffer.compare(Buffer.from(u2.mkp), Buffer.from(u.mkp)) === 0, 'UTF-8 round trip must be byte-exact');

// Shift-JIS archives must still be detected as CP932.
const jp = '【アオイ】\r\n「こんにちは」\r\n*';
const j = build([jp], 'cp932');
const arcJ = MK.parseArchive(j.mkh, j.mkp);
assert.strictEqual(arcJ.encoding, 'cp932');
assert.strictEqual(MK.decodeText(arcJ.scripts[0].bytes, arcJ.encoding), jp);

// Pure ASCII keeps the legacy default.
const a = build(['#wait 3000'], 'cp932');
assert.strictEqual(MK.parseArchive(a.mkh, a.mkp).encoding, 'cp932');

// UTF-8 can store anything; CP932 cannot store emoji or Cyrillic-free gaps.
assert.deepStrictEqual(MK.unencodableChars('я😀', 'utf-8'), []);
assert.deepStrictEqual(MK.unencodableChars('日本😀', 'cp932'), ['😀']);
console.log('ENCODING TESTS PASSED');
