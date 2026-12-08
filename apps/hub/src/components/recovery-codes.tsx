'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Popup } from '@/components/ui/popup.tsx';
import { t } from '@/i18n/index.ts';

/**
 * Коды восстановления - один раз (D-066): окно закрывается только после отметки "сохранил(а)",
 * Escape и клик по фону его не закрывают, а после закрытия коды из состояния родителя убираются.
 */
export function RecoveryCodes({ codes, onClose }: { codes: string[] | null; onClose: () => void }) {
  const titleId = useId();
  const [saved, setSaved] = useState(false);
  return (
    <Popup open={codes !== null} titleId={titleId} onClose={() => { if (saved) onClose(); }}>
      <div className="gf-popup-heading"><h2 id={titleId}>{t.totp.codesTitle}</h2></div>
      <p>{t.totp.codesLead}</p>
      <ul className="gf-recovery-codes" data-testid="recovery-codes">
        {(codes ?? []).map(code => <li key={code}><code>{code}</code></li>)}
      </ul>
      <label className="gf-check">
        <input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} data-testid="codes-saved" /> {t.totp.codesSaved}
      </label>
      <Button type="button" disabled={!saved} onClick={() => { setSaved(false); onClose(); }} data-testid="codes-done">{t.totp.codesDone}</Button>
    </Popup>
  );
}
