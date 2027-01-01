import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const QRCodeGen = require('./qr.js');

const cases = [
  { text: 'https://example.com/labels/42?x=1', ecl: 'L', version: 3, mask: 6, size: 29, hash: '5ca48800d7d54191ad217315aff460620260ce0693b2f0da8ab9a3dee9fbb027' },
  { text: 'WIFI:T:WPA;S:MyNet;P:secret123;;', ecl: 'Q', version: 3, mask: 0, size: 29, hash: 'b35f27e5f17a7b7d0aba912aaccc7d8a221264f95d36fc21113be1ad886377bc' },
  { text: 'BEGIN:VCARD\nVERSION:3.0\nFN:Ada Lovelace\nEND:VCARD', ecl: 'H', version: 6, mask: 6, size: 41, hash: 'ea0a10fb5e769ef964c861382ff562ea62320a62fb6432614e79b5da155cb6fd' },
  { text: 'x'.repeat(120), ecl: 'M', version: 7, mask: 2, size: 45, hash: 'b91b7e904d3e58a975798fdfb7444272ea2003b536350a6486d8dd7edd238cfe' },
  { text: 'café 日本語', ecl: 'M', version: 2, mask: 6, size: 25, hash: '15a51b59c635996c99ebb0609f1e740f65bec9920eda6d4e517ae65424face75' },
];

for (const c of cases) {
  test(`QR ${c.ecl} v${c.version} matches reference matrix for ${c.text.slice(0, 24)}`, () => {
    const result = QRCodeGen.encode(c.text, c.ecl);
    assert.equal(result.version, c.version);
    assert.equal(result.mask, c.mask);
    assert.equal(result.size, c.size);
    const matrix = result.modules.map((row) => row.join('')).join('\n');
    assert.equal(createHash('sha256').update(matrix).digest('hex'), c.hash);
  });
}

test('QR rejects payloads that exceed version 10 capacity', () => {
  assert.throws(() => QRCodeGen.encode('a'.repeat(300), 'M'), /too long/);
});
