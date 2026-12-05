import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useSyncState } from '../hooks/useSyncState';
import { syncManager } from '../sync/manager';

export interface NavItem {
  to: string;
  label: string;
  badge?: number;
}

const STATE_LABEL = { idle: 'Synced', syncing: 'Syncing…', offline: 'Offline', error: 'Sync failed' } as const;

/** Clipboard layout: light header with the rep chip, bottom nav on phones, sidebar on desktop. */
export function Layout({ title, who, nav, children }: { title: string; who: string; nav: NavItem[]; children: ReactNode }) {
  const { state, pending, issues } = useSyncState();
  return (
    <div className="shell">
      <aside className="side">
        <div className="mark">{title}</div>
        <nav className="nav">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}>
              <span>{n.label}</span>
              {!!n.badge && <em>{n.badge}</em>}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="head">
          <span className="chip">{who}</span>
          <button className={`sync sync-${state}`} onClick={() => syncManager.kick()}>
            {STATE_LABEL[state]}
            {pending > 0 && ` · ${pending} to send`}
            {issues > 0 && <strong> · {issues} issue(s)</strong>}
          </button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
