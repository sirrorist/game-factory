// QR-кодировщик без зависимостей: читалки в песочнице нет, поэтому проверяем по спецификации -
// формат БЧХ против известных значений, обе копии формата, синдромы Рида-Соломона по блокам и
// обратное чтение данных из матрицы.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatBits, qrBuild, qrPath, qrPenalty, reedSolomon } from '../src/lib/qr.ts';

test('биты формата M: маска 0 и 1 - значения из спецификации', () => {
  assert.equal(formatBits(0).toString(2).padStart(15, '0'), '101010000010010');
  assert.equal(formatBits(1).toString(2).padStart(15, '0'), '101000100100101');
});

test('Рид-Соломон: известный пример 16 данных + 10 коррекции (спецификация, "01234567")', () => {
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(reedSolomon(data, 10), [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
});

const alpha = (n: number) => { let x = 1; for (let i = 0; i < n; i++) { x <<= 1; if (x & 256) x ^= 0x11d; } return x; };
function gmul(a: number, b: number) { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a <<= 1; if (a & 256) a ^= 0x11d; } return r; }

for (const len of [20, 60, 90, 120, 180]) {
  test(`матрица для ${len} байт: размер, формат в обеих копиях, синдромы блоков равны нулю, данные читаются обратно`, () => {
    const text = 'otpauth://totp/' + 'a'.repeat(len - 15);
    const { matrix: m, fn, words, version, ecLen, blocks: [b1, d1, b2, d2] } = qrBuild(text, 0); // маска 0 - чтобы читать данные обратно без таблицы масок
    const size = 17 + 4 * version;
    assert.equal(m.length, size);
    const fmt = formatBits(0);
    for (let i = 0; i < 15; i++) {
      const want = ((fmt >> i) & 1) === 1;
      assert.equal(m[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i]![8], want, `копия 1, бит ${i}`);
      assert.equal(m[8]![i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i], want, `копия 2, бит ${i}`);
    }
    assert.equal(m[size - 8]![8], true, 'тёмный модуль');
    // Чтение данных из матрицы тем же змеевидным обходом, маска 0 снимается.
    const bits: number[] = [];
    let up = true;
    for (let c = size - 1; c > 0; c -= 2) {
      if (c === 6) c = 5;
      for (let i = 0; i < size; i++) {
        const r = up ? size - 1 - i : i;
        for (const cc of [c, c - 1]) if (!fn[r]![cc]) bits.push(Number(m[r]![cc]! !== ((r + cc) % 2 === 0)));
      }
      up = !up;
    }
    const read: number[] = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) read.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    assert.deepEqual(read.slice(0, words.length), words);
    // Разбор по блокам и проверка синдромов: многочлен блока при x = a^0..a^(ec-1) обращается в нуль.
    const counts = [...Array<number>(b1).fill(d1), ...Array<number>(b2).fill(d2)];
    const dataBlocks = counts.map(() => [] as number[]), ecBlocks = counts.map(() => [] as number[]);
    let at = 0;
    for (let i = 0; i < Math.max(d1, d2); i++) counts.forEach((n, b) => { if (i < n) dataBlocks[b]!.push(words[at++]!); });
    for (let i = 0; i < ecLen; i++) counts.forEach((_, b) => ecBlocks[b]!.push(words[at++]!));
    assert.equal(at, words.length);
    dataBlocks.forEach((d, b) => {
      const poly = [...d, ...ecBlocks[b]!];
      for (let s = 0; s < ecLen; s++) {
        let acc = 0; for (const coef of poly) acc = gmul(acc, alpha(s)) ^ coef;
        assert.equal(acc, 0, `синдром ${s} блока ${b}`);
      }
    });
    // Заголовок данных: режим 0100, длина, затем байты текста.
    const head = dataBlocks.flat();
    assert.equal(head[0]! >> 4, 0b0100);
    const encoded = [...new TextEncoder().encode(text)];
    const lenBits = version > 9 ? 16 : 8, stream = head.map(b => b.toString(2).padStart(8, '0')).join('');
    assert.equal(parseInt(stream.slice(4, 4 + lenBits), 2), encoded.length);
    const got = [...Array(encoded.length)].map((_, i) => parseInt(stream.slice(4 + lenBits + i * 8, 4 + lenBits + i * 8 + 8), 2));
    assert.deepEqual(got, encoded);
  });
}

test('слишком длинный текст - ошибка; путь SVG непуст', () => {
  assert.throws(() => qrBuild('x'.repeat(420)), /не помещается/);
  assert.match(qrPath(qrBuild('abc').matrix), /^M/);
});

// Эталон - независимая реализация (см. поле source в файле): для каждой из 8 масок матрица должна
// совпасть бит в бит, значит верны и размещение, и формат, и версия, и блоки, и сами маски.
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/qr-reference.json', import.meta.url), 'utf8')) as {
  cases: { text: string; version: number; masks: string[] }[];
};
const unpack = (hex: string, size: number): boolean[][] => {
  const bits = BigInt('0x' + hex).toString(2).slice(1);
  assert.equal(bits.length, size * size);
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => bits[r * size + c] === '1'));
};

for (const { text, version, masks } of REFERENCE.cases) {
  test(`матрица совпадает с эталоном для всех масок: версия ${version}, ${new TextEncoder().encode(text).length} байт`, () => {
    const size = 17 + 4 * version;
    masks.forEach((hex, mask) => assert.deepEqual(qrBuild(text, mask).matrix, unpack(hex, size), `маска ${mask}`));
  });
  test(`выбор маски по штрафам: версия ${version} берёт минимум qrPenalty из восьми эталонных матриц`, () => {
    const scores = masks.map(hex => qrPenalty(unpack(hex, 17 + 4 * version)));
    const want = scores.indexOf(Math.min(...scores));
    assert.equal(qrBuild(text).mask, want, `штрафы ${scores.join(', ')}`);
    assert.ok(new Set(scores).size > 1, 'штрафы масок не различаются - тест ничего не проверяет');
  });
}

test('штраф: серия из 6 - 4 очка (3 + 1), блок 2x2 - 3, метка 1:1:3:1:1 - 40, доля тёмных - по шагам 5%', () => {
  const grid = (rows: string[]) => rows.map(r => [...r].map(ch => ch === '1'));
  // Чередующиеся модули: серий, блоков и меток нет, тёмных ровно половина (11x11 - нечётно, поэтому 12x12).
  const checker = Array.from({ length: 12 }, (_, r) => Array.from({ length: 12 }, (_, c) => (r + c) % 2 === 0));
  assert.equal(qrPenalty(checker), 0);
  // Одна строка из шести тёмных подряд в шахматном поле: серия 4, плюс блоков 2x2 нет.
  const run = checker.map(row => row.slice());
  for (let c = 0; c < 6; c++) run[0]![c] = true;
  const base = qrPenalty(run);
  assert.ok(base >= 4, 'серия из 6 даёт хотя бы 4');
  // Только метка: окно 10111010000 в строке из 11 модулей (остальное - шахматка).
  const finder = grid(['10111010000', ...Array.from({ length: 10 }, (_, r) => ('01010101010'.slice(r % 2) + '01010101010').slice(0, 11))]);
  assert.ok(qrPenalty(finder) >= 40, 'метка даёт 40');
  // Все модули тёмные: доля 100% - k = 9 шагов -> 90 очков за N4.
  const allDark = Array.from({ length: 10 }, () => new Array<boolean>(10).fill(true));
  const n1 = 10 * 2 * (3 + 5), n2 = 3 * 81;
  assert.equal(qrPenalty(allDark), n1 + n2 + 90);
});
