// Tests T57 : encodeur QR (js/qr-code.js). Aucun lecteur de QR n'est installé (pas de dépendance) : le test RELIT la matrice par un
// décodeur écrit ici, indépendant de l'encodeur là où c'est possible : motifs fixes, bits de format (table de la norme), syndromes
// Reed-Solomon nuls (évaluation du polynôme, pas de division), puis lecture du mode octets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, qrSvg, QR_MAX_VERSION } from '../js/qr-code.js';

// --- GF(256) par tables log/exp (indépendant du produit bit à bit de l'encodeur) ---
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
/** Table des formats du niveau M (ISO/IEC 18004, tableau C.1), masques 0 à 7. */
const FORMAT_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function alignmentCenters(v, size) {
  if (v === 1) return [];
  const count = Math.floor(v / 7) + 2;
  const step = v === 32 ? 26 : Math.ceil((size - 13) / (count - 1) / 2) * 2;
  const pos = [6];
  for (let i = count - 1; i >= 1; i--) pos.splice(1, 0, size - 7 - (count - 1 - i) * step);
  return pos.sort((a, b) => a - b);
}

/** Modules réservés (motifs fixes, format, version), recalculés ici. */
function reserved(v, size) {
  const r = Array.from({ length: size }, () => new Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) r[y][x] = true; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) mark(x, y); // repère, séparateur et format en haut à gauche
  for (let y = 0; y < 9; y++) for (let x = 0; x < 8; x++) { mark(size - 1 - x, y); mark(y, size - 1 - x); } // haut à droite, bas à gauche
  const pos = alignmentCenters(v, size);
  for (const a of pos) for (const b of pos) {
    if ((a === 6 && b === 6) || (a === 6 && b === size - 7) || (a === size - 7 && b === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(a + dx, b + dy);
  }
  if (v >= 7) for (let i = 0; i < 18; i++) { mark(size - 11 + (i % 3), Math.floor(i / 3)); mark(Math.floor(i / 3), size - 11 + (i % 3)); }
  return r;
}

/** Décode une matrice : vérifie ce qui peut l'être et rend le texte. */
function decode(m) {
  const size = m.length;
  const v = (size - 17) / 4;
  assert.ok(Number.isInteger(v) && v >= 1 && v <= QR_MAX_VERSION, `taille ${size}`);
  // Motifs de repérage : 7x7 aux trois coins (anneau noir, anneau blanc, carré noir 3x3).
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const d = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      assert.equal(m[oy + y][ox + x], d !== 2, `repère ${ox},${oy}`);
    }
  }
  for (let i = 8; i < size - 8; i++) { assert.equal(m[6][i], i % 2 === 0, 'ligne de cadence'); assert.equal(m[i][6], i % 2 === 0, 'colonne de cadence'); }
  assert.equal(m[size - 8][8], true, 'module noir');
  // Format (1re copie, autour du repère en haut à gauche), lu bit 14 -> 0.
  const read = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const format = read.reduce((acc, [x, y], i) => acc | ((m[y][x] ? 1 : 0) << i), 0);
  const second = [...Array(8)].map((_, i) => [size - 1 - i, 8]).concat([...Array(7)].map((_, i) => [8, size - 7 + i]));
  const format2 = second.reduce((acc, [x, y], i) => acc | ((m[y][x] ? 1 : 0) << i), 0);
  const mask = FORMAT_M.indexOf(format);
  assert.ok(mask >= 0, `format inconnu ${format.toString(2)}`);
  assert.equal(format2, format, 'deux copies du format identiques');
  // Lecture en zigzag des modules de données, démasqués.
  const res = reserved(v, size);
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!res[y][x]) bits.push(m[y][x] !== MASKS[mask](x, y) ? 1 : 0);
      }
    }
  }
  const total = Math.floor(bits.length / 8);
  const cw = [...Array(total)].map((_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0));
  // Désentrelacement, puis syndromes Reed-Solomon : chaque bloc évalué en alpha^0..alpha^(ecc-1) doit valoir 0.
  const nb = BLOCKS[v];
  const ecc = ECC[v];
  const shortLen = Math.floor(total / nb);
  const shortBlocks = nb - (total % nb);
  const blocks = [...Array(nb)].map(() => []);
  let k = 0;
  const dataLen = (b) => shortLen - ecc + (b < shortBlocks ? 0 : 1);
  for (let i = 0; i <= shortLen - ecc; i++) for (let b = 0; b < nb; b++) if (i < dataLen(b)) blocks[b].push(cw[k++]);
  for (let i = 0; i < ecc; i++) for (let b = 0; b < nb; b++) blocks[b].push(cw[k++]);
  for (const block of blocks) {
    for (let s = 0; s < ecc; s++) {
      let acc = 0;
      for (const c of block) acc = mul(acc, EXP[s]) ^ c;
      assert.equal(acc, 0, `syndrome ${s} non nul (version ${v}, masque ${mask})`);
    }
  }
  const data = blocks.flatMap((b) => b.slice(0, b.length - ecc));
  const dbits = data.flatMap((c) => [...Array(8)].map((_, i) => (c >>> (7 - i)) & 1));
  let p = 0;
  const take = (n) => { let x = 0; for (let i = 0; i < n; i++) x = (x << 1) | dbits[p++]; return x; };
  assert.equal(take(4), 0b0100, 'mode octets');
  const len = take(v <= 9 ? 8 : 16);
  const bytes = [...Array(len)].map(() => take(8));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const URL_QR = 'https://hnaoai.github.io/Clone90/#/fichiers?mac=192.168.1.93%3A8443&code=0123456789abcdef0123456789abcdef';

test('T57 QR code : l\'adresse du partage est relue à l\'identique (motifs, format, Reed-Solomon, données)', () => {
  assert.equal(decode(encodeQr(URL_QR)), URL_QR);
});

test('T57 QR code : versions 1 à 10, caractères accentués et emoji (UTF-8), texte vide', () => {
  for (const t of ['', 'a', 'x'.repeat(14), 'x'.repeat(15), 'é'.repeat(50), 'y'.repeat(120), 'Mac 😀 ' + 'q'.repeat(100), 'z'.repeat(213)]) {
    assert.equal(decode(encodeQr(t)), t, `${t.length} caractères`);
  }
  assert.equal(encodeQr('a').length, 21, 'version 1');
  assert.equal(encodeQr('z'.repeat(213)).length, 57, 'version 10');
});

test('T57 QR code : texte trop long -> erreur claire', () => {
  assert.throws(() => encodeQr('z'.repeat(214)), /trop long/);
});

test('T57 QR code : image SVG avec marge de 4 modules, fond blanc', () => {
  const svg = qrSvg(encodeQr('a'));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 29 29"/);
  assert.match(svg, /fill="#fff"/);
  assert.match(svg, /M4 4h1v1h-1z/, 'premier module noir décalé de la marge');
});
