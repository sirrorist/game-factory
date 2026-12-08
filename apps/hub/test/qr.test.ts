// QR для TOTP - обёртка над npm `qrcode`. Кодирование проверять заново незачем (читалки в песочнице
// нет, но библиотека своя у всех): здесь - закрепление матрицы против эталона, форма матрицы по
// спецификации (три поисковых узора, служебные линии) и длинная ссылка размером как в бою.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { qrMatrix, qrPath } from '../src/lib/qr.ts';
import { otpauthUri } from '../src/lib/factor-client.ts';

// Эталон собран той же библиотекой (поле source в файле): это защита от тихой смены вывода
// при обновлении qrcode и от порчи обёртки (транспонирование, инверсия), а не сверка с другой реализацией.
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/qr-reference.json', import.meta.url), 'utf8')) as {
  cases: { text: string; version: number; mask: number; matrix: string }[];
};
const unpack = (hex: string, size: number): boolean[][] => {
  const bits = BigInt('0x' + hex).toString(2).slice(1);
  assert.equal(bits.length, size * size);
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => bits[r * size + c] === '1'));
};

for (const { text, version, matrix } of REFERENCE.cases) {
  test(`матрица совпадает с эталоном: версия ${version}, ${new TextEncoder().encode(text).length} байт`, () => {
    const m = qrMatrix(text);
    assert.equal(m.length, 17 + 4 * version);
    assert.deepEqual(m, unpack(matrix, m.length));
  });
  test(`форма матрицы: поисковые узоры в трёх углах, линии синхронизации, тёмный модуль - версия ${version}`, () => {
    const m = qrMatrix(text), n = m.length;
    const finder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
        const want = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        assert.equal(m[r0 + r]![c0 + c], want, `узор (${r0},${c0}) модуль ${r},${c}`);
      }
    };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) {
      assert.equal(m[6]![i], i % 2 === 0, `горизонтальная линия, ${i}`);
      assert.equal(m[i]![6], i % 2 === 0, `вертикальная линия, ${i}`);
    }
    assert.equal(m[n - 8]![8], true, 'тёмный модуль');
  });
}

test('ссылка otpauth длиной как в бою кодируется без ошибки', () => {
  // Секрет - 32 символа base32 (160 бит), почта - до 254 знаков по RFC 5321; в пути и параметре кодируется.
  const email = 'a'.repeat(64) + '@' + 'b'.repeat(63) + '.' + 'c'.repeat(63) + '.example';
  const uri = otpauthUri(email, 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  assert.ok(uri.length > 250, `ссылка слишком короткая для проверки: ${uri.length}`);
  const m = qrMatrix(uri);
  assert.ok(m.length >= 21 && m.length === m[0]!.length);
  assert.match(qrPath(m), /^M/);
});

test('текст, не помещающийся в QR, - ошибка (экран настройки её ловит); путь SVG непуст', () => {
  assert.throws(() => qrMatrix('x'.repeat(3000)));
  assert.match(qrPath(qrMatrix('abc')), /^M/);
});
