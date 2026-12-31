/* Minimal offline QR Code encoder (byte mode, versions 1-10, ECC L/M/Q/H).
 * Returns { size, modules } where modules[y][x] is 1 for dark, 0 for light.
 * Exposed as window.QRCodeGen and module.exports for Node verification.
 */
(function (root) {
  'use strict';

  const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
  const ECC_PER_BLOCK = {
    L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
    M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
    Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
    H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28]
  };
  const NUM_BLOCKS = {
    L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
    M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
    Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
    H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8]
  };
  const ALIGN = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
  ];
  const FORMAT_ECL = { L: 1, M: 0, Q: 3, H: 2 };

  // GF(256) with primitive polynomial 0x11D.
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    let g = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(g.length + 1).fill(0);
      for (let j = 0; j < g.length; j++) {
        next[j] ^= g[j];
        next[j + 1] ^= gfMul(g[j], GF_EXP[i]);
      }
      g = next;
    }
    return g;
  }

  function rsRemainder(data, gen) {
    const degree = gen.length - 1;
    const rem = new Array(degree).fill(0);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      if (factor !== 0) {
        for (let j = 0; j < degree; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function dataCodewords(version, ecl) {
    return TOTAL_CODEWORDS[version] - ECC_PER_BLOCK[ecl][version] * NUM_BLOCKS[ecl][version];
  }

  function countBits(version) {
    return version <= 9 ? 8 : 16;
  }

  function maxBytes(version, ecl) {
    const capacityBits = dataCodewords(version, ecl) * 8;
    const overhead = 4 + countBits(version);
    return Math.floor((capacityBits - overhead) / 8);
  }

  function chooseVersion(byteLen, ecl) {
    for (let v = 1; v <= 10; v++) {
      if (byteLen <= maxBytes(v, ecl)) return v;
    }
    throw new Error('Message is too long for a QR code on this label');
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
    return Array.from(Buffer.from(text, 'utf8'));
  }

  function pushBits(bits, value, length) {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }

  function buildDataCodewords(bytes, version, ecl) {
    const capacity = dataCodewords(version, ecl) * 8;
    const bits = [];
    pushBits(bits, 0x4, 4);
    pushBits(bits, bytes.length, countBits(version));
    for (const b of bytes) pushBits(bits, b, 8);
    const terminator = Math.min(4, capacity - bits.length);
    for (let i = 0; i < terminator; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      out.push(b);
    }
    let pad = 0;
    while (out.length < capacity / 8) {
      out.push(pad % 2 === 0 ? 0xec : 0x11);
      pad++;
    }
    return out;
  }

  function addEccAndInterleave(raw, version, ecl) {
    const eccLen = ECC_PER_BLOCK[ecl][version];
    const blocks = NUM_BLOCKS[ecl][version];
    const gen = rsGenerator(eccLen);
    const dataTotal = raw.length;
    const shortLen = Math.floor(dataTotal / blocks);
    const shortBlocks = blocks - (dataTotal % blocks);
    const parts = [];
    let offset = 0;
    for (let i = 0; i < blocks; i++) {
      const len = shortLen + (i < shortBlocks ? 0 : 1);
      const dat = raw.slice(offset, offset + len);
      offset += len;
      parts.push({ data: dat, ecc: rsRemainder(dat, gen) });
    }
    const result = [];
    for (let i = 0; i < shortLen + 1; i++) {
      for (let b = 0; b < blocks; b++) {
        if (i < parts[b].data.length) result.push(parts[b].data[i]);
      }
    }
    for (let i = 0; i < eccLen; i++) {
      for (let b = 0; b < blocks; b++) result.push(parts[b].ecc[i]);
    }
    return result;
  }

  function createMatrix(size) {
    return Array.from({ length: size }, () => new Array(size).fill(0));
  }

  function buildBase(version, codewords) {
    const size = version * 4 + 17;
    const m = createMatrix(size);
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    function setFn(x, y, dark) {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      m[y][x] = dark ? 1 : 0;
      reserved[y][x] = true;
    }

    function drawFinder(cx, cy) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cx + dx, cy + dy, dist <= 3 && dist !== 2);
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    for (let i = 8; i < size - 8; i++) {
      setFn(i, 6, i % 2 === 0);
      setFn(6, i, i % 2 === 0);
    }

    const positions = ALIGN[version];
    for (const ay of positions) {
      for (const ax of positions) {
        const nearTopLeft = ax <= 8 && ay <= 8;
        const nearTopRight = ax >= size - 9 && ay <= 8;
        const nearBottomLeft = ax <= 8 && ay >= size - 9;
        if (nearTopLeft || nearTopRight || nearBottomLeft) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFn(ax + dx, ay + dy, dist !== 1);
          }
        }
      }
    }

    setFn(8, size - 8, true);

    // Reserve format-information cells; the actual bits are written per mask.
    for (let i = 0; i <= 5; i++) setFn(8, i, false);
    setFn(8, 7, false);
    setFn(8, 8, false);
    setFn(7, 8, false);
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, false);
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, false);
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, false);

    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = (bits >>> i) & 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFn(a, b, bit !== 0);
        setFn(b, a, bit !== 0);
      }
    }

    // Place data bits in the two-column zigzag, skipping function modules.
    const dataBits = [];
    for (const byte of codewords) {
      for (let i = 7; i >= 0; i--) dataBits.push((byte >>> i) & 1);
    }
    let bitIndex = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!reserved[y][x]) {
            if (bitIndex < dataBits.length) {
              m[y][x] = dataBits[bitIndex];
              bitIndex++;
            } else {
              m[y][x] = 0;
            }
          }
        }
      }
    }
    return { size, m, reserved };
  }

  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function formatBits(ecl, mask) {
    const data = (FORMAT_ECL[ecl] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function writeFormat(m, size, ecl, mask) {
    const bits = formatBits(ecl, mask);
    function put(x, y, i) {
      m[y][x] = (bits >>> i) & 1;
    }
    for (let i = 0; i <= 5; i++) put(8, i, i);
    put(8, 7, 6);
    put(8, 8, 7);
    put(7, 8, 8);
    for (let i = 9; i < 15; i++) put(14 - i, 8, i);
    for (let i = 0; i < 8; i++) put(size - 1 - i, 8, i);
    for (let i = 8; i < 15; i++) put(8, size - 15 + i, i);
    m[size - 8][8] = 1;
  }

  function penalty(m, size) {
    let score = 0;
    // Rule 1: runs of 5+ modules.
    for (let y = 0; y < size; y++) {
      let run = 1;
      for (let x = 1; x < size; x++) {
        if (m[y][x] === m[y][x - 1]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let x = 0; x < size; x++) {
      let run = 1;
      for (let y = 1; y < size; y++) {
        if (m[y][x] === m[y - 1][x]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    // Rule 2: 2x2 blocks.
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
    // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on one side.
    const patterns = ['10111010000', '00001011101'];
    function lineScore(get) {
      let s = 0;
      for (let i = 0; i <= size - 11; i++) {
        let pat = '';
        for (let j = 0; j < 11; j++) pat += get(i + j);
        if (pat === patterns[0] || pat === patterns[1]) s += 40;
      }
      return s;
    }
    for (let y = 0; y < size; y++) score += lineScore((x) => m[y][x]);
    for (let x = 0; x < size; x++) score += lineScore((y) => m[y][x]);
    // Rule 4: dark/light balance.
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += m[y][x];
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text, ecl) {
    const level = (ecl || 'M').toUpperCase();
    if (!ECC_PER_BLOCK[level]) throw new Error('Unsupported QR error correction level');
    const bytes = encodeUtf8(text);
    const version = chooseVersion(bytes.length, level);
    const data = buildDataCodewords(bytes, version, level);
    const codewords = addEccAndInterleave(data, version, level);
    const base = buildBase(version, codewords);
    let best = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const m = base.m.map((row) => row.slice());
      for (let y = 0; y < base.size; y++) {
        for (let x = 0; x < base.size; x++) {
          if (!base.reserved[y][x] && maskBit(mask, x, y)) m[y][x] ^= 1;
        }
      }
      writeFormat(m, base.size, level, mask);
      const s = penalty(m, base.size);
      if (s < bestScore) {
        bestScore = s;
        best = { size: base.size, modules: m, mask, version, ecl: level };
      }
    }
    return best;
  }

  const api = { encode, _internal: { buildDataCodewords, addEccAndInterleave, formatBits, maskBit, rsGenerator, rsRemainder } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.QRCodeGen = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
