'use client';
// Erişilebilir pencere (K148): role="dialog", aria-modal, başlıkla adlandırılır; açılınca odak ilk alana (data-autofocus)
// gider, Tab/Shift+Tab pencerede döner (odak tuzağı), Esc ve kapat düğmesi kapatır, kapanınca odak açan düğmeye döner.
// Arka plan kaydırılmaz (gövdeye sınıf). Satır içi stil yok (CSP); görünüm app/app.css .za-dialog.
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { AppIcon } from './icons.tsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Dialog({
  titleId, title, closeLabel, onClose, returnFocus, children, describedBy,
}: {
  titleId: string;
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
  describedBy?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    const back = returnFocus.current;
    document.body.classList.add('za-modal-open');
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => {
      document.body.classList.remove('za-modal-open');
      back?.focus();
    };
  }, [returnFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !ref.current.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !ref.current.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="za-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="za-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
        {...(describedBy ? { 'aria-describedby': describedBy } : {})} onKeyDown={onKeyDown}>
        <div className="za-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="za-dialog-close" onClick={onClose} aria-label={closeLabel}>
            <AppIcon name="close" />
          </button>
        </div>
        <div className="za-dialog-body">{children}</div>
      </div>
    </div>
  );
}
