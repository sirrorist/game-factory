import { qrMatrix, qrPath } from '@/lib/qr.ts';
import { t } from '@/i18n/index.ts';

/** QR-код SVG: светлое поле в четыре модуля вокруг тёмных - читалки на тёмной теме тоже справляются. */
export function QrCode({ text, size = 192 }: { text: string; size?: number }) {
  // Слишком длинная ссылка (почта) не должна ронять экран настройки: остаётся ручной секрет.
  let matrix: boolean[][];
  try { matrix = qrMatrix(text); } catch { return <p className="text-muted-foreground" role="status" data-testid="totp-qr-failed">{t.totp.qrFailed}</p>; }
  const n = matrix.length, quiet = 4;
  return (
    <svg role="img" aria-label={t.totp.qrLabel} width={size} height={size} viewBox={`${-quiet} ${-quiet} ${n + quiet * 2} ${n + quiet * 2}`}
      shapeRendering="crispEdges" data-testid="totp-qr">
      <rect x={-quiet} y={-quiet} width={n + quiet * 2} height={n + quiet * 2} fill="#fff" />
      <path d={qrPath(matrix)} fill="#000" />
    </svg>
  );
}
