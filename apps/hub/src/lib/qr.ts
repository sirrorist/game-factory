// QR-код без зависимостей: байтовый режим, коррекция M, версии 1-10 (до 213 байт) - хватает на otpauth-ссылку.
// Маска фиксирована (0): любая из восьми допустима, читалки пробуют все.

const EC: Record<number, [number, number, number, number, number]> = {
  // версия: [байт коррекции на блок, блоков 1, данных в блоке 1, блоков 2, данных в блоке 2]
  1: [10, 1, 16, 0, 0], 2: [16, 1, 28, 0, 0], 3: [26, 1, 44, 0, 0], 4: [18, 2, 32, 0, 0], 5: [24, 2, 43, 0, 0],
  6: [16, 4, 27, 0, 0], 7: [18, 4, 31, 0, 0], 8: [22, 2, 38, 2, 39], 9: [22, 3, 36, 2, 37], 10: [26, 4, 43, 1, 44],
};
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

/** Остаток от деления данных на порождающий многочлен: байты коррекции Рида-Соломона. */
export function reedSolomon(data: number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((c, j) => { next[j] = next[j]! ^ c; next[j + 1] = next[j + 1]! ^ mul(c, EXP[i]!); });
    gen = next;
  }
  const rem = new Array<number>(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < ecLen; i++) rem[i] = rem[i]! ^ mul(gen[i + 1]!, factor);
  }
  return rem;
}

function bch(value: number, poly: number, polyBits: number): number {
  let v = value << (polyBits - 1);
  for (let i = 31; i >= polyBits - 1; i--) if (v & (1 << i)) v ^= poly << (i - polyBits + 1);
  return v;
}
/** 15 бит формата: уровень M (00), маска, код БЧХ, XOR 0x5412. */
export const formatBits = (mask: number) => ((((0b00 << 3) | mask) << 10) | bch(((0b00 << 3) | mask), 0x537, 11)) ^ 0x5412;
const versionBits = (version: number) => (version << 12) | bch(version, 0x1f25, 13);

function capacity(version: number) { const [, b1, d1, b2, d2] = EC[version]!; return b1 * d1 + b2 * d2; }

/** Для проверок: матрица, служебные модули, слова данных и версия. */
export function qrBuild(text: string) {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 1;
  while (version <= 10 && capacity(version) < bytes.length + 2 + (version > 9 ? 1 : 0)) version++;
  if (version > 10) throw new Error('текст не помещается в QR-код');
  const total = capacity(version), bits: number[] = [];
  const put = (value: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(0b0100, 4); put(bytes.length, version > 9 ? 16 : 8); bytes.forEach(b => put(b, 8));
  for (let i = 0; i < 4 && bits.length < total * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);

  const [ecLen, b1, d1, b2, d2] = EC[version]!;
  const blocks: { data: number[]; ec: number[] }[] = [];
  let at = 0;
  for (const [count, size] of [[b1, d1], [b2, d2]] as const) for (let i = 0; i < count; i++) {
    const part = data.slice(at, at += size); blocks.push({ data: part, ec: reedSolomon(part, ecLen) });
  }
  const words: number[] = [];
  for (let i = 0; i < Math.max(d1, d2); i++) for (const b of blocks) if (i < b.data.length) words.push(b.data[i]!);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) words.push(b.ec[i]!);

  const size = 17 + 4 * version;
  const m: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, v: boolean) => { m[r]![c] = v; fn[r]![c] = true; };
  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const rr = r0 + r, cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      set(rr, cc, inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)));
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  const al = ALIGN[version]!;
  for (const r of al) for (const c of al) {
    if (fn[r]![c]) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  set(size - 8, 8, true);
  const mask = 0, fmt = formatBits(mask);
  // Формат: две копии (как в спецификации), бит i - младший первым.
  for (let i = 0; i < 15; i++) {
    const v = ((fmt >> i) & 1) === 1;
    set(i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, 8, v);
    set(8, i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, v);
  }
  set(size - 8, 8, true);
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const v = ((vb >> i) & 1) === 1, a = Math.floor(i / 3), b = (i % 3) + size - 11;
      set(a, b, v); set(b, a, v);
    }
  }
  // Данные змейкой по двум столбцам справа налево, без вертикальной линии синхронизации.
  const all: number[] = [];
  for (const w of words) for (let i = 7; i >= 0; i--) all.push((w >> i) & 1);
  let k = 0, up = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c = 5;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const cc of [c, c - 1]) {
        if (fn[r]![cc]) continue;
        const bit = k < all.length ? all[k++] === 1 : false;
        m[r]![cc] = bit !== ((r + cc) % 2 === 0);
      }
    }
    up = !up;
  }
  return { matrix: m, fn, words, version, ecLen, blocks: [b1, d1, b2, d2] as const };
}

export const qrMatrix = (text: string): boolean[][] => qrBuild(text).matrix;

/** Строка пути SVG: один прямоугольник 1x1 на тёмный модуль. */
export function qrPath(matrix: boolean[][]): string {
  let d = '';
  matrix.forEach((row, r) => row.forEach((dark, c) => { if (dark) d += `M${c} ${r}h1v1h-1z`; }));
  return d;
}
