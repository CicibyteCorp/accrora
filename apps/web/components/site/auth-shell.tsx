import type { ReactNode } from 'react';
import { Icon, Mark } from './icons.tsx';

/**
 * Giriş, kayıt ve parola sayfalarının iki sütunlu kartı (taslaktaki kayıt ekranı): masaüstünde solda koyu tanıtım
 * paneli, sağda form; mobilde tek sütun, form önce. DOM sırası form → panel (ekran okuyucu ve sekme sırası formla başlar).
 */
export function AuthShell({ title, pitchTitle, ticks, children }: { title: string; pitchTitle: string; ticks: readonly string[]; children: ReactNode }) {
  return (
    <section className="zm-auth" aria-labelledby="auth-title">
      <div className="zm-auth-band" aria-hidden="true"><div className="zm-grid-bg" /></div>
      <div className="zm-wrap">
        <div className="zm-auth-card">
          <div className="zm-auth-form">
            <h1 id="auth-title">{title}</h1>
            {children}
          </div>
          <aside className="zm-auth-pitch" aria-labelledby="auth-pitch-title">
            <Mark className="zm-mark-lg" />
            <h2 id="auth-pitch-title">{pitchTitle}</h2>
            <ul className="zm-ticks zm-ticks-col">
              {ticks.map((tick) => <li key={tick}><Icon name="ok" />{tick}</li>)}
            </ul>
          </aside>
        </div>
      </div>
    </section>
  );
}
