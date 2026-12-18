import { labLabel } from '../../engine/labLabel';
import { StorageStatus } from './StorageStatus';
// Estructura del portal: barra superior, búsqueda global, menú lateral, notificaciones, ajustes y avisos.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCloud, navigate, resourceHref, rgHref, useRoute } from '../hooks';
import { setUi, useUi, closePane } from '../uiStore';
import { Icon, ServiceIcon } from '../components/Icons';
import { confirmDialog, initials, Checkbox, Radio } from '../components/common';
import { SERVICES, serviceHref, serviceForType } from './services';
import { getProvider, providerLabel } from '../../engine/registry';
import { changed, getState, resetCloud, replaceState, flushSave, checkedCloud } from '../../engine/store';
import { flushRemote, hasPendingRemoteWrites, readKey } from '../../engine/persistence';
import { relTime } from '../../engine/util';
import { academyProgress, resetAcademy, replaceProgress } from '../academy/progress';

// ---------------------------------------------------------------- búsqueda global

function GlobalSearch() {
  const s = useCloud();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, []);
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [] as { group: string; label: string; sub: string; icon: string; href: string }[];
    const svc = SERVICES.filter((x) => (x.label + ' ' + (x.keywords ?? '')).toLowerCase().includes(t))
      .slice(0, 6)
      .map((x) => ({ group: 'Services', label: x.label, sub: x.category, icon: x.icon, href: serviceHref(x) }));
    const rgs = s.resourceGroups
      .filter((g) => g.name.toLowerCase().includes(t))
      .slice(0, 5)
      .map((g) => ({ group: 'Resource groups', label: g.name, sub: 'Resource group', icon: 'rg', href: rgHref(g.subscriptionId, g.name) }));
    const res = s.resources
      .filter((r) => !getProvider(r.type)?.hidden && r.name.toLowerCase().includes(t))
      .slice(0, 8)
      .map((r) => ({ group: 'Resources', label: r.name, sub: providerLabel(r.type), icon: getProvider(r.type)?.icon ?? 'all', href: resourceHref(r.id) }));
    const users = s.users
      .filter((u) => (u.displayName + u.userPrincipalName).toLowerCase().includes(t))
      .slice(0, 4)
      .map((u) => ({ group: 'Microsoft Entra ID', label: u.displayName, sub: u.userPrincipalName, icon: 'identity', href: '#/entra/users' }));
    const docs = 'documentation help academy lesson exercise'.includes(t) ? [{ group: 'Academy', label: 'Open the Academy', sub: 'Learning', icon: 'academy', href: '#/academy' }] : [];
    return [...svc, ...res, ...rgs, ...users, ...docs];
  }, [q, s.resources.length, s.resourceGroups.length, s.users.length]);
  const go = (href: string) => {
    setOpen(false);
    setQ('');
    navigate(href);
  };
  let lastGroup = '';
  return (
    <div className="topbar-search" ref={ref}>
      <Icon name="search" className="icon" size={14} />
      <input
        placeholder="Search resources, services and documents (G+/)"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setSel(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel(Math.min(sel + 1, results.length - 1));
          if (e.key === 'ArrowUp') setSel(Math.max(sel - 1, 0));
          if (e.key === 'Enter' && results[sel]) go(results[sel].href);
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && q.trim() ? (
        <div className="search-results">
          {!results.length ? <div className="muted" style={{ padding: '10px 14px' }}>No results found for "{q}".</div> : null}
          {results.map((r, i) => {
            const head = r.group !== lastGroup ? <h5>{r.group}</h5> : null;
            lastGroup = r.group;
            return (
              <div key={i}>
                {head}
                <div className={`search-item${i === sel ? ' sel' : ''}`} onMouseEnter={() => setSel(i)} onMouseDown={() => go(r.href)}>
                  <ServiceIcon name={r.icon} />
                  <span>{r.label}</span>
                  <span className="sub">{r.sub}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- barra superior

export function TopBar() {
  const s = useCloud();
  const u = useUi();
  const unread = s.notifications.filter((n) => !n.read).length;
  const unreadMail = s.emails.filter((m) => !m.read).length;
  const prog = academyProgress();
  return (
    <div className="topbar">
      <button className="topbar-btn" onClick={() => setUi({ navCollapsed: !u.navCollapsed })} title="Show or hide portal menu">
        <Icon name="menu" />
      </button>
      <a className="brand" href="#/" style={{ textDecoration: 'none' }}>
        Microsoft Azure <small>· Azure Lab</small>
      </a>
      <button className="topbar-btn academy-btn" onClick={() => navigate('/academy')} title="Academy: levels and guided exercises">
        🎓 Academy <span style={{ opacity: 0.8, fontWeight: 400 }}>· {prog.xp} XP</span>
      </button>
      <GlobalSearch />
      <button className={`topbar-btn${u.shellOpen ? ' active' : ''}`} onClick={() => setUi({ shellOpen: !u.shellOpen })} title="Cloud Shell">
        <Icon name="shell" />
      </button>
      <button className="topbar-btn" onClick={() => navigate('/devops')} title="Azure DevOps">
        <ServiceIcon name="devops" size={16} />
      </button>
      <button className="topbar-btn" onClick={() => navigate('/mail')} title="Mail (simulated)">
        <Icon name="info" style={{ display: 'none' }} />
        <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
          <path d="M2 4h16v12H2zm1.4 1.7v8.9h13.2V5.7L10 10.6zM4.2 5.4 10 9.2l5.8-3.8z" />
        </svg>
        {unreadMail ? <span className="badge">{unreadMail}</span> : null}
      </button>
      <button className={`topbar-btn${u.notificationsOpen ? ' active' : ''}`} onClick={() => setUi({ notificationsOpen: !u.notificationsOpen, settingsOpen: false, accountOpen: false })} title="Notifications">
        <Icon name="bell" />
        {unread ? <span className="badge">{unread}</span> : null}
      </button>
      <button className={`topbar-btn${u.settingsOpen ? ' active' : ''}`} onClick={() => setUi({ settingsOpen: !u.settingsOpen, notificationsOpen: false, accountOpen: false })} title="Settings">
        <Icon name="gear" />
      </button>
      <button className="topbar-btn" onClick={() => navigate('/academy/guide')} title="Help and guide">
        <Icon name="help" />
      </button>
      <button className={`topbar-btn${u.accountOpen ? ' active' : ''}`} onClick={() => setUi({ accountOpen: !u.accountOpen, notificationsOpen: false, settingsOpen: false })} title={s.me.upn}>
        <span className="topbar-account">
          <span>{s.me.upn}</span>
          <small>{labLabel(s.tenant.displayName)}</small>
        </span>
        <span className="avatar">{initials(s.me.displayName)}</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- menú lateral

const NAV: ({ id: string; label: string; icon: string; href: string } | 'sep' | { title: string })[] = [
  { id: 'home', label: 'Home', icon: 'all', href: '#/' },
  { id: 'academy', label: 'Academy', icon: 'academy', href: '#/academy' },
  { id: 'services', label: 'All services', icon: 'all', href: '#/services' },
  'sep',
  { title: 'Favorites' },
  { id: 'resources', label: 'All resources', icon: 'all', href: '#/resources' },
  { id: 'groups', label: 'Resource groups', icon: 'rg', href: '#/groups' },
  { id: 'vm', label: 'Virtual machines', icon: 'vm', href: '#/browse/' + encodeURIComponent('Microsoft.Compute/virtualMachines') },
  { id: 'webapp', label: 'App Services', icon: 'webapp', href: '#/browse/' + encodeURIComponent('Microsoft.Web/sites') },
  { id: 'storage', label: 'Storage accounts', icon: 'storage', href: '#/browse/' + encodeURIComponent('Microsoft.Storage/storageAccounts') },
  { id: 'sql', label: 'SQL databases', icon: 'sqldb', href: '#/browse/' + encodeURIComponent('Microsoft.Sql/servers/databases') },
  { id: 'vnet', label: 'Virtual networks', icon: 'vnet', href: '#/browse/' + encodeURIComponent('Microsoft.Network/virtualNetworks') },
  { id: 'aks', label: 'Kubernetes', icon: 'aks', href: '#/browse/' + encodeURIComponent('Microsoft.ContainerService/managedClusters') },
  { id: 'acr', label: 'Container registries', icon: 'acr', href: '#/browse/' + encodeURIComponent('Microsoft.ContainerRegistry/registries') },
  { id: 'kv', label: 'Key vaults', icon: 'keyvault', href: '#/browse/' + encodeURIComponent('Microsoft.KeyVault/vaults') },
  'sep',
  { id: 'entra', label: 'Microsoft Entra ID', icon: 'entra', href: '#/entra' },
  { id: 'monitor', label: 'Monitor', icon: 'monitor', href: '#/monitor' },
  { id: 'cost', label: 'Cost Management', icon: 'cost', href: '#/cost' },
  { id: 'advisor', label: 'Advisor', icon: 'advisor', href: '#/advisor' },
  { id: 'policy', label: 'Policy', icon: 'policy', href: '#/policy' },
  { id: 'subs', label: 'Subscriptions', icon: 'subscription', href: '#/subscriptions' },
  'sep',
  { id: 'devops', label: 'Azure DevOps', icon: 'devops', href: '#/devops' },
];

export function SideNav() {
  const u = useUi();
  const route = useRoute();
  const cur = '#' + route.path;
  return (
    <nav className={`sidenav${u.navCollapsed ? ' collapsed' : ''}`}>
      {NAV.map((n, i) => {
        if (n === 'sep') return <div key={i} className="sidenav-sep" />;
        if ('title' in n) return <div key={i} className="sidenav-title">{n.title}</div>;
        const active = n.href === '#/' ? cur === '#/' : cur.startsWith(n.href);
        return (
          <a key={n.id} href={n.href} className={`sidenav-item${active ? ' active' : ''}`} title={n.label}>
            <ServiceIcon name={n.icon} />
            <span className="label">{n.label}</span>
          </a>
        );
      })}
    </nav>
  );
}

// ---------------------------------------------------------------- notificaciones

export function NotificationsFlyout() {
  const s = useCloud();
  const u = useUi();
  useEffect(() => {
    if (!u.notificationsOpen) return;
    const t = setTimeout(() => {
      let any = false;
      for (const n of getState().notifications)
        if (!n.read && n.level !== 'progress') {
          n.read = true;
          any = true;
        }
      if (any) changed();
    }, 1500);
    return () => clearTimeout(t);
  }, [u.notificationsOpen, s.notifications.length]);
  if (!u.notificationsOpen) return null;
  const icon = (l: string) => (l === 'success' ? <Icon name="success" style={{ color: 'var(--success)' }} /> : l === 'error' ? <Icon name="error" style={{ color: 'var(--danger-icon)' }} /> : l === 'warning' ? <Icon name="warn" style={{ color: 'var(--warning-icon)' }} /> : l === 'progress' ? <span className="spinner" /> : <Icon name="info" style={{ color: 'var(--accent)' }} />);
  return (
    <div className="flyout">
      <div className="flyout-head">
        <h3>Notifications</h3>
        <button
          className="btn small"
          onClick={() => {
            getState().notifications = getState().notifications.filter((n) => n.level === 'progress');
            changed();
          }}
        >
          Dismiss all
        </button>
        <button className="close-x" onClick={() => setUi({ notificationsOpen: false })}>
          <Icon name="close" />
        </button>
      </div>
      <div className="flyout-body">
        {!s.notifications.length ? <div className="empty">No new notifications.</div> : null}
        {s.notifications.slice(0, 60).map((n) => (
          <div key={n.id} className={`notif${n.read ? '' : ' unread'}`}>
            {icon(n.level)}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="t">{n.title}</div>
              <div className="m">{n.message}</div>
              <div className="time">
                {relTime(n.time)}
                {n.link ? (
                  <>
                    {' · '}
                    <a
                      onClick={() => {
                        setUi({ notificationsOpen: false });
                        navigate(n.link!.startsWith('#') ? n.link! : n.link!);
                      }}
                    >
                      Go to resource
                    </a>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- configuración

export function SettingsFlyout() {
  const s = useCloud();
  const u = useUi();
  const fileRef = useRef<HTMLInputElement>(null);
  if (!u.settingsOpen) return null;
  const set = (patch: Partial<typeof s.settings>) => {
    Object.assign(getState().settings, patch);
    changed();
  };
  const exportState = () => {
    flushSave();
    const blob = new Blob([JSON.stringify({ cloud: getState(), academy: readKey('azlab:academy:v1') }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `azure-lab-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  return (
    <div className="flyout">
      <div className="flyout-head">
        <h3>Simulator settings</h3>
        <button className="close-x" onClick={() => setUi({ settingsOpen: false })}>
          <Icon name="close" />
        </button>
      </div>
      <div className="flyout-body" style={{ padding: '8px 18px 24px' }}>
        <div className="section-title">Appearance</div>
        <Radio
          value={s.settings.theme}
          onChange={(v) => set({ theme: v })}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
        <div className="section-title">Provisioning speed</div>
        <Radio
          value={s.settings.speed}
          onChange={(v) => set({ speed: v })}
          options={[
            { value: 'instant', label: 'Instant', help: 'Resources are created immediately.' },
            { value: 'fast', label: 'Fast (recommended)', help: 'A few seconds so you can see intermediate states.' },
            { value: 'realistic', label: 'Realistic', help: 'VM creation takes longer than resource group creation.' },
          ]}
        />
        <div className="section-title">Academy</div>
        <Checkbox checked={s.settings.freeMode} onChange={(v) => set({ freeMode: v })} label="Free mode: unlock all levels" />
        <div className="help muted small" style={{ marginBottom: 10 }}>
          Complete the exercises in one level to unlock the next.
        </div>
        <button
          className="btn"
          onClick={async () => {
            if (await confirmDialog({ title: 'Reset Academy progress', message: 'This removes XP, completed exercises and quiz results. Your resources are kept.', confirmText: 'Reset progress', danger: true })) resetAcademy();
          }}
        >
          Reset Academy progress
        </button>
        <div className="section-title">Data</div>
        <StorageStatus />
        <p className="muted small">Import replaces the current cloud or Academy progress. Export first to keep a separate backup. Use a lab export, nube.json or academia.json.</p>
        <div className="btn-row">
          <button className="btn" onClick={exportState}>
            <Icon name="download" /> Export
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> Import
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const data = JSON.parse(await f.text());
                const academyOnly = data?.v === 1 && !data.cloud;
                const cloud = academyOnly ? null : checkedCloud(data?.cloud ?? data);
                const progress = academyOnly ? data : data.academy ? JSON.parse(data.academy) : null;
                if (progress && (progress.v !== 1 || !progress.steps || !progress.done || !progress.quiz || !progress.lessons))
                  throw Error('Invalid Academy file.');
                if (hasPendingRemoteWrites()) {
                  await flushRemote();
                  if (hasPendingRemoteWrites()) throw Error('Save the current lab first.');
                }
                if (!window.confirm('Replace ' + (academyOnly ? 'Academy progress' : progress ? 'the current cloud and Academy progress' : 'the current cloud') + ' with this backup?')) return;
                if (cloud) replaceState(cloud);
                if (progress) replaceProgress(JSON.stringify(progress));
                flushSave();
                await flushRemote();
                if (!hasPendingRemoteWrites()) location.reload();
              } catch (err: any) {
                alert('Import failed: ' + (err?.message ?? err));
              }
            }}
          />
        </div>
        <div className="section-title" style={{ color: 'var(--danger)' }}>
          Danger zone
        </div>
        <p className="muted small">Reset removes resources, users, DevOps projects and Cloud Shell files. Academy progress is kept.</p>
        <button
          className="btn danger"
          onClick={async () => {
            if (await confirmDialog({ title: 'Reset simulated cloud', message: 'All content in your simulated cloud will be removed.', confirmText: 'Reset', danger: true, requireText: 'RESET' })) {
              resetCloud();
              setUi({ settingsOpen: false });
              navigate('/');
              await flushRemote();
              if (!hasPendingRemoteWrites()) location.reload();
            }
          }}
        >
          Reset cloud
        </button>
      </div>
    </div>
  );
}

export function AccountMenu() {
  const s = useCloud();
  const u = useUi();
  if (!u.accountOpen) return null;
  return (
    <div className="menu" style={{ position: 'fixed', top: 40, right: 0, width: 320, padding: 16 }} onMouseLeave={() => setUi({ accountOpen: false })}>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="avatar" style={{ width: 48, height: 48, fontSize: 18 }}>
          {initials(s.me.displayName)}
        </span>
        <div>
          <div style={{ fontWeight: 600, fontSize: 15 }}>{s.me.displayName}</div>
          <div className="muted small">{s.me.upn}</div>
          <div className="muted small">Directory {labLabel(s.tenant.displayName)}</div>
        </div>
      </div>
      <button onClick={() => (setUi({ accountOpen: false }), navigate('/entra'))}>View account in Microsoft Entra ID</button>
      <button onClick={() => (setUi({ accountOpen: false }), navigate('/subscriptions'))}>My subscriptions</button>
      <button onClick={() => (setUi({ accountOpen: false }), navigate('/academy'))}>My Academy progress</button>
    </div>
  );
}

// ---------------------------------------------------------------- avisos y panel de contexto

export function Toasts() {
  const u = useUi();
  // Notifications already show the result. Keep the flyout controls accessible.
  if (u.notificationsOpen || u.settingsOpen || u.accountOpen) return null;
  const lastSuccess = u.toasts.filter(t => t.level === 'success').at(-1);
  return (
    <div className="toasts" aria-live="polite">
      {u.toasts.filter(t => t.level !== 'success' || t === lastSuccess).map((t) => (
        <div key={t.id} className={`toast ${t.level}`}>
          <Icon name={t.level === 'success' ? 'success' : t.level === 'error' ? 'error' : t.level === 'warning' ? 'warn' : 'info'} style={{ color: t.level === 'success' ? 'var(--success)' : t.level === 'error' ? 'var(--danger-icon)' : t.level === 'warning' ? 'var(--warning-icon)' : 'var(--accent)', marginTop: 2 }} />
          <div style={{ minWidth: 0 }}>
            <div className="t">{t.title}</div>
            {t.message ? <div className="m">{t.message}</div> : null}
          </div>
          <button className="close-x" style={{marginLeft:'auto'}} aria-label="Dismiss notification"
            onClick={() => setUi((state) => ({toasts:state.toasts.filter(item => item.id !== t.id)}))}>×</button>
        </div>
      ))}
    </div>
  );
}

export function PaneHost() {
  const u = useUi();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && getUiPane()) closePane();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  if (!u.pane) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && closePane()}>
      <div className="pane" style={u.pane.width ? { width: u.pane.width } : undefined}>
        <div className="pane-head">
          <div style={{ flex: 1 }}>
            <h2>{u.pane.title}</h2>
            {u.pane.subtitle ? <div className="muted small">{u.pane.subtitle}</div> : null}
          </div>
          <button className="close-x" onClick={closePane}>
            <Icon name="close" />
          </button>
        </div>
        {u.pane.render()}
      </div>
    </div>
  );
}

function getUiPane() {
  return document.querySelector('.pane');
}

export function serviceIconForType(type: string) {
  return getProvider(type)?.icon ?? serviceForType(type)?.icon ?? 'all';
}
