(() => {
'use strict';
/*
 * مولّد QR صغير ومحلي بالكامل لعرض كود المحل من غير إنترنت أو مكتبة خارجية.
 * ثابت على الإصدار 3 ومستوى تصحيح M، وده يكفي كود المحل القصير.
 * الوضع Byte وUTF-8، والمسح نفسه يتم بـ BarcodeDetector في sync.js.
 */
const VERSION = 3;
const SIZE = VERSION * 4 + 17; // 29
const DATA_CODEWORDS = 44;
const ECC_CODEWORDS = 26;
const ALIGNMENT_CENTER = 22;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();
const gfMul = (a, b) => a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;

function reedSolomonDivisor(degree) {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}
function reedSolomonRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}
function dataCodewords(text) {
  const bytes = new TextEncoder().encode(String(text));
  if (bytes.length > 42) throw new Error('النص أطول من سعة QR المحلي.');
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0x4, 4);          // Byte mode
  push(bytes.length, 8); // Character count for versions 1-9
  bytes.forEach(byte => push(byte, 8));
  const capacityBits = DATA_CODEWORDS * 8;
  push(0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) push(pad, 8);
  const out = new Uint8Array(DATA_CODEWORDS);
  bits.forEach((bit, i) => { out[i >> 3] |= bit << (7 - (i & 7)); });
  return out;
}
function formatBits(mask) {
  // ECC level M indicator is 00, so the five data bits are just the mask.
  let remainder = mask;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ (((remainder >>> 9) & 1) * 0x537);
  return ((mask << 10) | remainder) ^ 0x5412;
}
function baseMatrix() {
  const modules = Array.from({length:SIZE}, () => new Int8Array(SIZE).fill(-1));
  const set = (x, y, value) => {
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) modules[y][x] = value;
  };
  // Timing patterns.
  for (let i = 0; i < SIZE; i++) {
    set(i, 6, i % 2 === 0 ? 1 : 0);
    set(6, i, i % 2 === 0 ? 1 : 0);
  }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, dist !== 2 && dist !== 4 ? 1 : 0);
    }
  };
  finder(3, 3); finder(SIZE - 4, 3); finder(3, SIZE - 4);
  // Alignment pattern (only one besides the finder corners in version 3).
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    set(ALIGNMENT_CENTER + dx, ALIGNMENT_CENTER + dy,
      Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0);
  }
  // Reserve format-information cells; values are drawn after mask choice.
  for (let i = 0; i < 9; i++) {
    if (modules[8][i] < 0) modules[8][i] = 0;
    if (modules[i][8] < 0) modules[i][8] = 0;
  }
  for (let i = 0; i < 8; i++) {
    modules[8][SIZE - 1 - i] = 0;
    modules[SIZE - 1 - i][8] = 0;
  }
  modules[SIZE - 8][8] = 1; // Dark module
  return modules;
}
function drawFormat(modules, mask) {
  const bits = formatBits(mask);
  const bit = i => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i++) modules[8][i] = bit(i);
  modules[8][7] = bit(6);
  modules[8][8] = bit(7);
  modules[7][8] = bit(8);
  for (let i = 9; i < 15; i++) modules[14 - i][8] = bit(i);
  for (let i = 0; i < 8; i++) modules[SIZE - 1 - i][8] = bit(i);
  for (let i = 8; i < 15; i++) modules[8][SIZE - 15 + i] = bit(i);
  modules[SIZE - 8][8] = 1;
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
];
function penalty(modules) {
  let score = 0;
  const lines = [];
  for (let y = 0; y < SIZE; y++) lines.push([...modules[y]]);
  for (let x = 0; x < SIZE; x++) lines.push(modules.map(row => row[x]));
  for (const line of lines) {
    let runColor = line[0], run = 1;
    for (let i = 1; i <= SIZE; i++) {
      if (i < SIZE && line[i] === runColor) run++;
      else {
        if (run >= 5) score += run - 2;
        runColor = line[i]; run = 1;
      }
    }
  }
  for (let y = 0; y < SIZE - 1; y++) for (let x = 0; x < SIZE - 1; x++) {
    const color = modules[y][x];
    if (modules[y][x + 1] === color && modules[y + 1][x] === color && modules[y + 1][x + 1] === color) score += 3;
  }
  let dark = 0;
  modules.forEach(row => row.forEach(value => { if (value) dark++; }));
  const percent = dark * 100 / (SIZE * SIZE);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}
function matrix(text) {
  const data = dataCodewords(text);
  const ecc = reedSolomonRemainder(data, reedSolomonDivisor(ECC_CODEWORDS));
  const codewords = [...data, ...ecc];
  const bits = [];
  codewords.forEach(byte => {
    for (let i = 7; i >= 0; i--) bits.push((byte >>> i) & 1);
  });
  // Version 3 has 7 remainder bits.
  for (let i = 0; i < 7; i++) bits.push(0);

  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const modules = baseMatrix();
    let bitIndex = 0;
    for (let right = SIZE - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vertical = 0; vertical < SIZE; vertical++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? SIZE - 1 - vertical : vertical;
          if (modules[y][x] < 0) {
            let value = bitIndex < bits.length ? bits[bitIndex++] : 0;
            if (MASKS[mask](x, y)) value ^= 1;
            modules[y][x] = value;
          }
        }
      }
    }
    drawFormat(modules, mask);
    const score = penalty(modules);
    if (!best || score < best.score) best = {modules, mask, score};
  }
  return best.modules.map(row => [...row]);
}
function svg(text, options = {}) {
  const modules = matrix(text);
  const quiet = 4;
  const dimension = SIZE + quiet * 2;
  let path = '';
  modules.forEach((row, y) => row.forEach((value, x) => {
    if (value) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  }));
  const label = String(options.label || 'QR code').replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${dimension}" height="${dimension}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
const api = {matrix, svg, size:SIZE, version:VERSION};
if (typeof window !== 'undefined') window.CashQr = api;
if (typeof module !== 'undefined') module.exports = api;
})();
