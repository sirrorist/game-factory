// QR-код для настройки TOTP: тонкая обёртка над npm `qrcode` (node-qrcode, MIT). Кодирование,
// Рид-Соломон и выбор маски - в библиотеке; здесь только перевод её матрицы в то, что берёт
// components/qr-code.tsx. Уровень коррекции M, режим и версию библиотека выбирает по тексту.
import QRCode from 'qrcode';

/** Матрица модулей: true - тёмный. Слишком длинный текст - исключение библиотеки. */
export function qrMatrix(text: string): boolean[][] {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => data[r * size + c] === 1));
}

/** Строка пути SVG: один прямоугольник 1x1 на тёмный модуль. */
export function qrPath(matrix: boolean[][]): string {
  let d = '';
  matrix.forEach((row, r) => row.forEach((dark, c) => { if (dark) d += `M${c} ${r}h1v1h-1z`; }));
  return d;
}
