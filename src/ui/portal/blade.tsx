// Piezas comunes de los blades: cabecera, menú, información esencial y secciones genéricas
// (registro de actividad, IAM, etiquetas, bloqueos, JSON).
import { useMemo, useState, type ReactNode } from 'react';
import { useCloud, navigate, resourceHref } from '../hooks';
import { openPane, closePane } from '../uiStore';
import { Icon, ServiceIcon } from '../components/Icons';
import { CliBox, Callout, CommandBar, DataTable, Field, JsonView, KeyValueEditor, Radio, Select, TextInput, confirmDialog, useAsync } from '../components/common';
import { portalAction, cliText } from './../portalCli';
import { terminal, openUrl } from '../terminal/controller';
import type { EssentialValue } from '../../engine/registry';
import { listRoleAssignments, principalDisplay } from '../../engine/services/identity';
import { allRoleDefinitions, locksAffecting } from '../../engine/arm';
import { isWithinScope, parseResourceId } from '../../engine/ids';
import { formatDate, relTime } from '../../engine/util';

// ---------------------------------------------------------------- estructura

export interface MenuItem {
  id: string;
  label: string;
  icon: string;
  group?: string;
}

export function Crumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <div className="breadcrumb">
      {items.map((c, i) => (
        <span key={i} className="row" style={{ gap: 6 }}>
          {c.href ? <a href={c.href}>{c.label}</a> : <span>{c.label}</span>}
          {i < items.length - 1 ? <Icon name="chevron" size={10} /> : null}
        </span>
      ))}
    </div>
  );
}

export function BladeLayout({
  crumbs,
  icon,
  title,
  subtitle,
  menu,
  active,
  hrefFor,
  children,
}: {
  crumbs: { label: string; href?: string }[];
  icon: string;
  title: string;
  subtitle: string;
  menu: MenuItem[];
  active: string;
  hrefFor: (id: string) => string;
  children: ReactNode;
}) {
  const [filter, setFilter] = useState('');
  let lastGroup: string | undefined = '';
  const items = menu.filter((m) => !filter || m.label.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="blade-header">
        <Crumbs items={crumbs} />
        <div className="page-head" style={{ marginBottom: 10 }}>
          <ServiceIcon name={icon} size={34} />
          <div>
            <h1>
              {title}
              {menu.find((m) => m.id === active) && active !== 'overview' ? <span style={{ fontWeight: 400 }}> | {menu.find((m) => m.id === active)!.label}</span> : null}
            </h1>
            <div className="subtitle">{subtitle}</div>
          </div>
        </div>
      </div>
      <div className="blade" style={{ flex: 1, minHeight: 0 }}>
        <div className="blade-menu">
          <div className="filter">
            <input className="input" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {items.map((m) => {
            const head = m.group !== lastGroup && m.group ? <div className="blade-menu-group">{m.group}</div> : null;
            lastGroup = m.group;
            return (
              <div key={m.id}>
                {head}
                <a className={`blade-menu-item${m.id === active ? ' active' : ''}`} href={hrefFor(m.id)}>
                  <Icon name={m.icon} style={{ color: 'var(--accent)' }} />
                  {m.label}
                </a>
              </div>
            );
          })}
        </div>
        <div className="blade-body">{children}</div>
      </div>
    </div>
  );
}

export function EssentialValueView({ v }: { v: EssentialValue }) {
  if (typeof v === 'string') return <>{v}</>;
  if (!v.link) return <>{v.text}</>;
  if (v.link.startsWith('/subscriptions/')) return <a href={resourceHref(v.link)}>{v.text}</a>;
  if (v.link.startsWith('#')) return <a href={v.link}>{v.text}</a>;
  return (
    <a onClick={() => openUrl(v.link!)} title="Open in the simulated browser">
      {v.text}
    </a>
  );
}

export function Essentials({ left, right, onJson }: { left: [string, EssentialValue | ReactNode][]; right: [string, EssentialValue | ReactNode][]; onJson?: () => void }) {
  const [open, setOpen] = useState(true);
  const cell = (v: EssentialValue | ReactNode) => (typeof v === 'string' || (v && typeof v === 'object' && 'text' in (v as any)) ? <EssentialValueView v={v as EssentialValue} /> : (v as ReactNode));
  return (
    <>
      <div className="essentials-head" onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} /> Essentials
        <span className="spacer" />
        {onJson ? (
          <a
            onClick={(e) => {
              e.stopPropagation();
              onJson();
            }}
            className="small"
            style={{ fontWeight: 400 }}
          >
            JSON view
          </a>
        ) : null}
      </div>
      {open ? (
        <div className="essentials">
          <div>
            {left.map(([k, v]) => (
              <div key={k} className="ess-row">
                <span className="k">{k}</span>
                <span className="v">{cell(v)}</span>
              </div>
            ))}
          </div>
          <div>
            {right.map(([k, v]) => (
              <div key={k} className="ess-row">
                <span className="k">{k}</span>
                <span className="v">{cell(v)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Caja con comandos de CLI equivalentes (didáctica) y botón para ejecutarlos en Cloud Shell. */
export function CliHints({ title = 'Equivalent Azure CLI commands', cmds }: { title?: string; cmds: { label: string; cmd: string }[] }) {
  if (!cmds.length) return null;
  return (
    <div className="card" style={{ marginTop: 20 }}>
      <h3 className="row" style={{ gap: 8 }}>
        <Icon name="terminal" style={{ color: 'var(--accent)' }} /> {title}
      </h3>
      {cmds.map((c) => (
        <div key={c.cmd} style={{ marginBottom: 10 }}>
          <div className="muted small" style={{ marginBottom: 4 }}>
            {c.label}
          </div>
          <CliBox cmd={c.cmd} onRun={() => terminal.typeCommand(c.cmd)} />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- registro de actividad

export function ActivitySection({ scope }: { scope: string }) {
  const s = useCloud();
  const [q, setQ] = useState('');
  const rows = useMemo(
    () =>
      s.activityLog
        .filter((e) => isWithinScope(e.resourceId, scope) || e.resourceId.toLowerCase() === scope.toLowerCase())
        .filter((e) => !q || (e.operationName + e.caller + e.resourceId + e.status).toLowerCase().includes(q.toLowerCase()))
        .slice()
        .reverse()
        .slice(0, 300),
    [s.activityLog.length, scope, q],
  );
  const [sel, setSel] = useState<string | null>(null);
  const cur = rows.find((r) => r.id === sel);
  return (
    <>
      <Callout>The activity log shows the write operations (PUT, POST, DELETE) performed on the resources: who, what and when. Readings are not recorded.</Callout>
      <div className="list-toolbar">
        <input className="input" placeholder="Search for operation, user or resource" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{rows.length} events</span>
      </div>
      <DataTable
        rows={rows}
        rowKey={(r) => r.id}
        onRowClick={(r) => setSel(r.id === sel ? null : r.id)}
        columns={[
          { key: 'op', title: 'Operation name', render: (r) => r.operationName },
          { key: 'st', title: 'Status', render: (r) => <span className={`pill ${r.status === 'Succeeded' ? 'ok' : r.status === 'Failed' ? 'bad' : 'info'}`}>{r.status === 'Succeeded' ? 'Succeeded' : r.status === 'Failed' ? 'Error' : r.status}</span> },
          { key: 't', title: 'Time', render: (r) => <span title={formatDate(r.time)}>{relTime(r.time)}</span> },
          { key: 'res', title: 'Resource', render: (r) => r.resourceId.split('/').pop() },
          { key: 'c', title: 'Initiated by', render: (r) => r.caller },
        ]}
        empty="There are no events in the activity register for this area."
      />
      {cur ? (
        <div style={{ marginTop: 14 }}>
          <JsonView value={cur} />
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- IAM

const PRIVILEGED = ['Owner', 'Contributor', 'User Access Administrator', 'Role Based Access Control Administrator'];

function AddRoleAssignment({ scope, subscriptionId }: { scope: string; subscriptionId: string }) {
  const s = useCloud();
  const [step, setStep] = useState<'role' | 'members' | 'review'>('role');
  const [roleQ, setRoleQ] = useState('');
  const [privileged, setPrivileged] = useState(false);
  const [role, setRole] = useState<string>('');
  const [kind, setKind] = useState<'principal' | 'mi'>('principal');
  const [memberQ, setMemberQ] = useState('');
  const [member, setMember] = useState<{ id: string; name: string; type: string } | null>(null);
  const { busy, run } = useAsync();
  const roles = allRoleDefinitions().filter((r) => (privileged ? PRIVILEGED.includes(r.roleName) : !PRIVILEGED.includes(r.roleName)) && (r.roleName + r.description).toLowerCase().includes(roleQ.toLowerCase()));
  const candidates = (
    kind === 'principal'
      ? [...s.users.map((u) => ({ id: u.id, name: u.displayName, sub: u.userPrincipalName, type: 'User' })), ...s.groups.map((g) => ({ id: g.id, name: g.displayName, sub: 'Group', type: 'Group' })), ...s.servicePrincipals.filter((x) => x.servicePrincipalType === 'Application').map((x) => ({ id: x.id, name: x.displayName, sub: `Application · ${x.appId}`, type: 'ServicePrincipal' }))]
      : s.servicePrincipals.filter((x) => x.servicePrincipalType === 'ManagedIdentity').map((x) => ({ id: x.id, name: x.displayName, sub: 'Managed identity', type: 'ServicePrincipal' }))
  ).filter((c) => (c.name + c.sub).toLowerCase().includes(memberQ.toLowerCase()));
  const args = member ? ['role', 'assignment', 'create', '--assignee-object-id', member.id, '--assignee-principal-type', member.type, '--role', role, '--scope', scope] : [];
  return (
    <>
      <div className="pane-body">
        <div className="wizard-tabs">
          <button className={step === 'role' ? 'active' : ''} onClick={() => setStep('role')}>
            Role
          </button>
          <button className={step === 'members' ? 'active' : ''} onClick={() => role && setStep('members')}>
            Members
          </button>
          <button className={step === 'review' ? 'active' : ''} onClick={() => role && member && setStep('review')}>
            Review and assign
          </button>
        </div>
        {step === 'role' ? (
          <>
            <p className="muted">A role definition is a collection of permissions. Choose the role with the minimum necessary permissions (principle of minimum privilege).</p>
            <Radio
              value={privileged ? 'p' : 'j'}
              onChange={(v) => setPrivileged(v === 'p')}
              options={[
                { value: 'j', label: 'Job function roles', help: 'Access to specific resources (reader, contributor to a service...).' },
                { value: 'p', label: 'Privileged administrator roles', help: 'Owner, Contributor, User Access Administrator: They grant a lot of power.' },
              ]}
            />
            <input className="input" placeholder="Search by name or description" value={roleQ} onChange={(e) => setRoleQ(e.target.value)} style={{ margin: '10px 0' }} />
            <div className="table-wrap" style={{ maxHeight: 360 }}>
              <table className="grid">
                <tbody>
                  {roles.map((r) => (
                    <tr key={r.id} className={role === r.roleName ? 'selected' : undefined} onClick={() => setRole(r.roleName)} style={{ cursor: 'pointer' }}>
                      <td style={{ width: 28 }}>
                        <input type="radio" checked={role === r.roleName} readOnly />
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.roleName}</div>
                        <div className="muted small">{r.description}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : step === 'members' ? (
          <>
            <Field stack label="Assign access to">
              <Radio
                value={kind}
                onChange={(v) => {
                  setKind(v);
                  setMember(null);
                }}
                options={[
                  { value: 'principal', label: 'User, group or service principal' },
                  { value: 'mi', label: 'Managed identity' },
                ]}
              />
            </Field>
            <input className="input" placeholder="Search by Name" value={memberQ} onChange={(e) => setMemberQ(e.target.value)} style={{ marginBottom: 10 }} />
            <div className="table-wrap" style={{ maxHeight: 340 }}>
              <table className="grid">
                <tbody>
                  {candidates.map((c) => (
                    <tr key={c.id} className={member?.id === c.id ? 'selected' : undefined} onClick={() => setMember(c)} style={{ cursor: 'pointer' }}>
                      <td style={{ width: 28 }}>
                        <input type="radio" checked={member?.id === c.id} readOnly />
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{c.name}</div>
                        <div className="muted small">{c.sub}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!candidates.length ? <div className="empty">No results.</div> : null}
            </div>
          </>
        ) : (
          <>
            <div className="review-group">
              <h4>Role</h4>
              <div>{role}</div>
            </div>
            <div className="review-group">
              <h4>Scope</h4>
              <div className="mono small">{scope}</div>
            </div>
            <div className="review-group">
              <h4>Member</h4>
              <div>
                {member?.name} <span className="muted">({member?.type})</span>
              </div>
            </div>
            <div className="review-group">
              <h4>Equivalent command</h4>
              <CliBox cmd={cliText(args)} />
            </div>
          </>
        )}
      </div>
      <div className="pane-foot">
        {step !== 'review' ? (
          <button className="btn primary" disabled={(step === 'role' && !role) || (step === 'members' && !member)} onClick={() => setStep(step === 'role' ? 'members' : 'review')}>
            Next
          </button>
        ) : (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await portalAction('Add Role Assignment', args, { subscription: subscriptionId, success: `Role assigned ${role} a ${member?.name}` });
                if (r) closePane();
              })
            }
          >
            {busy ? 'Asignando...' : 'Review and assign'}
          </button>
        )}
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

export function IamSection({ scope, subscriptionId }: { scope: string; subscriptionId: string }) {
  const s = useCloud();
  const [tab, setTab] = useState<'assign' | 'roles' | 'check'>('assign');
  const [sel, setSel] = useState<string[]>([]);
  const [checkQ, setCheckQ] = useState('');
  const list = listRoleAssignments({ scope, includeInherited: true });
  const add = () => openPane({ title: 'Add Role Assignment', subtitle: scope, width: 640, render: () => <AddRoleAssignment scope={scope} subscriptionId={subscriptionId} /> });
  const remove = async () => {
    if (!sel.length) return;
    if (!(await confirmDialog({ title: 'Remove role assignments', message: `Remove ${sel.length} Role assignment(s)?`, confirmText: 'Remove', danger: true }))) return;
    const r = await portalAction('Remove Role Assignment', ['role', 'assignment', 'delete', '--ids', ...sel], { subscription: subscriptionId });
    if (r) setSel([]);
  };
  const checked = checkQ ? [...s.users, ...s.groups.map((g) => ({ ...g, userPrincipalName: 'Group' }))].filter((u: any) => (u.displayName + u.userPrincipalName).toLowerCase().includes(checkQ.toLowerCase())).slice(0, 5) : [];
  return (
    <>
      <CommandBar
        items={[
          { label: 'Add Role Assignment', icon: 'add', onClick: add },
          { label: 'Remove', icon: 'delete', onClick: remove, disabled: !sel.length || sel.some((id) => !list.find((a) => a.id === id && a.scope.toLowerCase() === scope.toLowerCase())) },
        ]}
      />
      <div className="tabs">
        {[
          ['check', 'Check Access'],
          ['assign', 'Role assignments'],
          ['roles', 'Roles'],
        ].map(([id, l]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id as any)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'assign' ? (
        <>
          <p className="muted">
            Assignments are inherited: a role assigned in the subscription or resource group is also applied here (column <i>Scope</i>).
          </p>
          <DataTable
            rows={list}
            rowKey={(a) => a.id}
            selectable
            selected={sel}
            onSelect={setSel}
            columns={[
              { key: 'n', title: 'Name', render: (a) => principalDisplay(a.principalId).name, sort: (a) => principalDisplay(a.principalId).name },
              { key: 't', title: 'Type', render: (a) => principalDisplay(a.principalId).type },
              { key: 'r', title: 'Role', render: (a) => a.roleDefinitionName, sort: (a) => a.roleDefinitionName },
              { key: 's', title: 'Scope', render: (a) => (a.scope.toLowerCase() === scope.toLowerCase() ? 'This resource' : `${parseResourceId(a.scope).resourceGroup ? 'Resource group (inherited)' : 'Subscription (inherited)'}`) },
            ]}
            empty="No role assignments at this scope."
          />
        </>
      ) : tab === 'roles' ? (
        <DataTable
          rows={allRoleDefinitions()}
          rowKey={(r) => r.id}
          columns={[
            { key: 'n', title: 'Name', render: (r) => <b>{r.roleName}</b>, sort: (r) => r.roleName },
            { key: 'd', title: 'Description', render: (r) => <span className="muted">{r.description}</span> },
            { key: 't', title: 'Type', render: (r) => (r.roleType === 'BuiltInRole' ? 'Built-in' : 'Custom') },
            { key: 'c', title: 'Assignments', render: (r) => list.filter((a) => a.roleDefinitionName === r.roleName).length },
          ]}
        />
      ) : (
        <>
          <p className="muted">Find a user or group to see what roles they have (direct or inherited) in this area.</p>
          <input className="input" style={{ maxWidth: 360, marginBottom: 12 }} placeholder="Name or email" value={checkQ} onChange={(e) => setCheckQ(e.target.value)} />
          {checked.map((u: any) => {
            const mine = list.filter((a) => a.principalId === u.id || s.groups.some((g) => g.id === a.principalId && g.members.includes(u.id)));
            return (
              <div key={u.id} className="card" style={{ marginBottom: 10 }}>
                <b>{u.displayName}</b> <span className="muted">{u.userPrincipalName}</span>
                <div style={{ marginTop: 6 }}>{mine.length ? mine.map((a) => <span key={a.id} className="tag">{a.roleDefinitionName}</span>) : <span className="muted">No access at this scope.</span>}</div>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- etiquetas

export function TagsSection({ kind, id, name, tags, subscriptionId }: { kind: 'resource' | 'rg'; id: string; name: string; tags: Record<string, string>; subscriptionId: string }) {
  const [rows, setRows] = useState<[string, string][]>(Object.entries(tags ?? {}));
  const { busy, run } = useAsync();
  const valid = rows.filter(([k]) => k.trim());
  const tagArgs = valid.map(([k, v]) => `${k.trim()}=${v}`);
  const args = kind === 'rg' ? ['group', 'update', '-n', name, '--tags', ...(tagArgs.length ? tagArgs : [''])] : ['resource', 'tag', '--ids', id, '--tags', ...(tagArgs.length ? tagArgs : [''])];
  return (
    <>
      <p className="muted">Use the same name and value on related resources to group their costs. For example, use environment=prod.</p>
      <div style={{ maxWidth: 640 }}>
        <KeyValueEditor value={rows} onChange={setRows} />
      </div>
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy} onClick={() => run(() => portalAction('Update tags', args, { subscription: subscriptionId, success: 'Tags updated' }))}>
          Apply
        </button>
        <button className="btn" onClick={() => setRows(Object.entries(tags ?? {}))}>
          Discard changes
        </button>
      </div>
      <div style={{ marginTop: 18, maxWidth: 760 }}>
        <div className="muted small" style={{ marginBottom: 4 }}>
          Equivalent command
        </div>
        <CliBox cmd={cliText(args)} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- bloqueos

function AddLock({ scope, subscriptionId }: { scope: string; subscriptionId: string }) {
  const [name, setName] = useState('');
  const [level, setLevel] = useState<'CanNotDelete' | 'ReadOnly'>('CanNotDelete');
  const [notes, setNotes] = useState('');
  const { busy, run } = useAsync();
  const p = parseResourceId(scope);
  const target = p.name ? ['--resource', scope] : p.resourceGroup ? ['-g', p.resourceGroup] : [];
  const args = ['lock', 'create', '-n', name, '--lock-type', level, ...target, ...(notes ? ['--notes', notes] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Lock name" required>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Lock type" required>
          <Select
            value={level}
            onChange={(v) => setLevel(v as any)}
            options={[
              { value: 'CanNotDelete', label: 'Delete (CanNotDelete)' },
              { value: 'ReadOnly', label: 'Read only (ReadOnly)' },
            ]}
          />
        </Field>
        <Field label="Notes">
          <TextInput value={notes} onChange={setNotes} />
        </Field>
        <Callout>
          <b>Delete</b>: can be read and modified, but not deleted. <b>Read only</b>: cannot be modified or deleted. Blocks are inherited and apply to all, including owners (Owner).
        </Callout>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button
          className="btn primary"
          disabled={!name || busy}
          onClick={() =>
            run(async () => {
              if (await portalAction('Create Lock', args, { subscription: subscriptionId, success: `Lock "${name}" created` })) closePane();
            })
          }
        >
          OK
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

export function LocksSection({ scope, subscriptionId }: { scope: string; subscriptionId: string }) {
  useCloud();
  const locks = locksAffecting(scope);
  return (
    <>
      <CommandBar items={[{ label: 'Add', icon: 'add', onClick: () => openPane({ title: 'Add Lock', render: () => <AddLock scope={scope} subscriptionId={subscriptionId} /> }) }]} />
      <p className="muted">Resource locks help prevent accidental changes or deletions.</p>
      <DataTable
        rows={locks}
        rowKey={(l) => l.id}
        columns={[
          { key: 'n', title: 'Lock name', render: (l) => <b>{l.name}</b> },
          { key: 't', title: 'Type', render: (l) => (l.level === 'CanNotDelete' ? 'Delete' : 'Read only') },
          { key: 's', title: 'Scope', render: (l) => (l.scope.toLowerCase() === scope.toLowerCase() ? 'This resource' : parseResourceId(l.scope).name ?? parseResourceId(l.scope).resourceGroup ?? 'Subscription') },
          { key: 'no', title: 'Notes', render: (l) => l.notes ?? '' },
          {
            key: 'a',
            title: '',
            render: (l) =>
              l.scope.toLowerCase() === scope.toLowerCase() ? (
                <button className="btn small" onClick={() => portalAction('Remove Lock', ['lock', 'delete', '--ids', l.id], { subscription: subscriptionId, success: 'Lock removed' })}>
                  Delete
                </button>
              ) : (
                <span className="muted small">Inherited</span>
              ),
          },
        ]}
        empty="No locks on this resource."
      />
    </>
  );
}

export function JsonSection({ obj, title = 'Resource JSON view' }: { obj: any; title?: string }) {
  return (
    <>
      <p className="muted">{title}: is the representation of the resource in Azure Resource Manager (which returns the API REST and <code>az resource show</code>).</p>
      <JsonView value={obj} maxHeight={640} />
    </>
  );
}

export function goResource(id: string) {
  navigate(resourceHref(id).slice(1));
}
