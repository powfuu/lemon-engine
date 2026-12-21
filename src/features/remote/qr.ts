/** Byte-mode QR, ECC level L, versions 1–5. Black modules, quiet zone added by the caller. */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] ?? 0;
})();

const exp = (i: number) => EXP[i] ?? 0;
const log = (i: number) => LOG[i] ?? 0;
const mul = (a: number, b: number) => (a && b ? exp(log(a) + log(b)) : 0);
const cell = (a: number[], i: number) => a[i] ?? 0;
const dark = (m: boolean[][], y: number, x: number) => m[y]?.[x] === true;
const paint = (m: boolean[][], y: number, x: number, v: boolean) => {
  const row = m[y];
  if (row && x >= 0 && x < row.length) row[x] = v;
};

function ecc(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] = cell(next, j) ^ mul(cell(gen, j), exp(i));
      next[j + 1] = cell(next, j + 1) ^ cell(gen, j);
    }
    gen = next;
  }
  const out = data.concat(new Array(n).fill(0));
  // gen is low-degree first; align its leading 1 with the current codeword.
  const lead = gen.length - 1;
  for (let i = 0; i < data.length; i++) {
    const c = cell(out, i);
    if (!c) continue;
    for (let j = 0; j <= lead; j++) out[i + j] = cell(out, i + j) ^ mul(cell(gen, lead - j), c);
  }
  return out.slice(data.length);
}

/** Data codewords and ECC length for level L, one block. */
const SPEC: Record<number, { data: number; ecc: number; align: number[] }> = {
  1: { data: 19, ecc: 7, align: [] },
  2: { data: 34, ecc: 10, align: [6, 18] },
  3: { data: 55, ecc: 15, align: [6, 22] },
  4: { data: 80, ecc: 20, align: [6, 26] },
  5: { data: 108, ecc: 26, align: [6, 30] },
};

function payload(text: string, cap: number): number[] {
  const bytes = [...new TextEncoder().encode(text)];
  const bits: number[] = [];
  const push = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const max = cap * 8;
  push(0, Math.min(4, Math.max(0, max - bits.length)));
  while (bits.length % 8) bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | (bits[i + b] ?? 0);
    out.push(v);
  }
  for (let i = 0; out.length < cap; i++) out.push(i % 2 ? 0x11 : 0xec);
  return out;
}

function formatBits(mask: number) {
  const data = (1 << 3) | mask; // ECC L = 01
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
}

const MASKS = [
  (x: number, y: number) => ((x + y) & 1) === 0,
  (_x: number, y: number) => (y & 1) === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (((y >> 1) + Math.floor(x / 3)) & 1) === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x: number, y: number) => ((((x * y) % 2) + ((x * y) % 3)) & 1) === 0,
  (x: number, y: number) => ((((x + y) % 2) + ((x * y) % 3)) & 1) === 0,
];

function penalty(m: boolean[][]) {
  const n = m.length;
  let p = 0;
  const run = (dark: boolean, len: number) => { if (len >= 5) p += 3 + (len - 5); return dark; };
  for (let y = 0; y < n; y++) {
    let on = dark(m, y, 0), len = 1;
    for (let x = 1; x < n; x++) { const bit = dark(m, y, x); if (bit === on) len++; else { run(on, len); on = bit; len = 1; } }
    run(on, len);
  }
  for (let x = 0; x < n; x++) {
    let on = dark(m, 0, x), len = 1;
    for (let y = 1; y < n; y++) { const bit = dark(m, y, x); if (bit === on) len++; else { run(on, len); on = bit; len = 1; } }
    run(on, len);
  }
  let darks = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const bit = dark(m, y, x);
    if (bit) darks++;
    if (x < n - 1 && y < n - 1 && bit === dark(m, y, x + 1) && bit === dark(m, y + 1, x) && bit === dark(m, y + 1, x + 1)) p += 3;
  }
  const ratio = Math.abs(darks / (n * n) * 100 - 50) / 5;
  return p + Math.floor(ratio) * 10;
}

/** Module matrix, true = dark. No quiet zone. */
export function qrMatrix(text: string): boolean[][] {
  const len = new TextEncoder().encode(text).length;
  const version = [1, 2, 3, 4, 5].find((v) => (SPEC[v]?.data ?? 0) >= len + 3);
  const spec = version === undefined ? undefined : SPEC[version];
  if (!version || !spec) throw new Error("El enlace es demasiado largo para el QR");
  const size = 17 + 4 * version;
  const func = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const base = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    paint(base, y, x, dark);
    paint(func, y, x, true);
  };
  const finder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) set(ox + x, oy + y, Math.max(Math.abs(x - 3), Math.abs(y - 3)) !== 2);
    for (let i = -1; i <= 7; i++) { set(ox + i, oy - 1, false); set(ox + i, oy + 7, false); set(ox - 1, oy + i, false); set(ox + 7, oy + i, false); }
  };
  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);
  for (let i = 8; i < size - 8; i++) { set(i, 6, (i & 1) === 0); set(6, i, (i & 1) === 0); }
  for (const y of spec.align) for (const x of spec.align) {
    if ((x < 9 && y < 9) || (x > size - 10 && y < 9) || (x < 9 && y > size - 10)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  set(8, 4 * version + 9, true);
  const reserve = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < size && y < size) paint(func, y, x, true); };
  for (let i = 0; i <= 8; i++) { reserve(8, i); reserve(i, 8); }
  for (let i = 0; i < 8; i++) { reserve(size - 1 - i, 8); reserve(8, size - 1 - i); }

  const bits: number[] = [];
  for (const b of [...payload(text, spec.data), ...ecc(payload(text, spec.data), spec.ecc)]) {
    for (let k = 7; k >= 0; k--) bits.push((b >>> k) & 1);
  }

  let best: boolean[][] | null = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = base.map((row) => row.slice());
    let bit = 0;
    let right = size - 1;
    let up = true;
    while (right > 0) {
      if (right === 6) right--;
      for (let dy = 0; dy < size; dy++) {
        const y = up ? size - 1 - dy : dy;
        for (let dx = 0; dx < 2; dx++) {
          const x = right - dx;
          if (dark(func, y, x)) continue;
          let module = bit < bits.length && bits[bit] === 1;
          bit++;
          if (MASKS[mask]?.(x, y)) module = !module;
          paint(m, y, x, module);
        }
      }
      up = !up;
      right -= 2;
    }
    const fmt = formatBits(mask);
    const on = (i: number) => ((fmt >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) paint(m, i, 8, on(i));
    paint(m, 7, 8, on(6));
    paint(m, 8, 8, on(7));
    paint(m, 8, 7, on(8));
    for (let i = 9; i < 15; i++) paint(m, 8, 14 - i, on(i));
    for (let i = 0; i < 8; i++) paint(m, 8, size - 1 - i, on(i));
    for (let i = 8; i < 15; i++) paint(m, size - 15 + i, 8, on(i));
    const score = penalty(m);
    if (score < bestScore) { bestScore = score; best = m; }
  }
  return best!;
}

/** SVG, black on white, with the required quiet zone. */
export function qrSvg(text: string): string {
  const m = qrMatrix(text);
  const n = m.length;
  const q = 4;
  let rects = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (dark(m, y, x)) rects += `<rect x="${x + q}" y="${y + q}" width="1" height="1"/>`;
  const s = n + q * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/>${rects}</svg>`;
}
