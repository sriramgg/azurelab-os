import { labLabel } from '../../engine/labLabel';
// Microsoft Entra ID: inquilino, usuarios, grupos, registros de aplicaciones y aplicaciones empresariales.
import { useState } from 'react';
import { useCloud } from '../hooks';
import { openPane, closePane } from '../uiStore';
import { BladeLayout, type MenuItem } from './blade';
import { Callout, CliBox, CommandBar, CopyButton, DataTable, Field, TextInput, Checkbox, confirmDialog, useAsync, Select } from '../components/common';
import { portalAction, cliText } from '../portalCli';
import { listRoleAssignments } from '../../engine/services/identity';
import { formatDate, relTime } from '../../engine/util';
import { Essentials } from './blade';

function NewUser() {
  const s = useCloud();
  const [display, setDisplay] = useState('');
  const [alias, setAlias] = useState('');
  const [pw, setPw] = useState('');
  const [job, setJob] = useState('');
  const { busy, run } = useAsync();
  const upn = `${alias}@${s.tenant.domain}`;
  const args = ['ad', 'user', 'create', '--display-name', display, '--user-principal-name', upn, '--password', pw, ...(job ? ['--job-title', job] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Main User Name" required help={`Login: ${upn}`}>
          <TextInput value={alias} onChange={setAlias} autoFocus />
        </Field>
        <Field label="Display Name" required>
          <TextInput value={display} onChange={setDisplay} />
        </Field>
        <Field label="Password" required help="Minimum 8 characters with 3 of: uppercase, lowercase, numbers and symbols.">
          <TextInput value={pw} onChange={setPw} type="password" />
        </Field>
        <Field label="Job title">
          <TextInput value={job} onChange={setJob} />
        </Field>
        <CliBox cmd={cliText(args.map((a) => (a === pw && pw ? '<password>' : a)))} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !alias || !display || !pw} onClick={() => run(async () => (await portalAction('Create User', args, { success: `User ${upn} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function NewGroup() {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const { busy, run } = useAsync();
  const args = ['ad', 'group', 'create', '--display-name', name, '--mail-nickname', name.replace(/[^\w-]/g, ''), ...(desc ? ['--description', desc] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Group type">
          <span>Security</span>
        </Field>
        <Field label="Group name" required>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Description">
          <TextInput value={desc} onChange={setDesc} />
        </Field>
        <Callout>Assigns Azure roles to groups rather than individual users: it is easier to maintain when people change teams.</Callout>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name} onClick={() => run(async () => (await portalAction('Create Group', args, { success: `Group ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Users() {
  const s = useCloud();
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const list = s.users.filter((u) => (u.displayName + u.userPrincipalName).toLowerCase().includes(q.toLowerCase()));
  const del = async () => {
    if (sel.includes(s.me.objectId)) return alert('You can\'t delete your own user.');
    if (!(await confirmDialog({ title: 'Remove users', message: `Delete ${sel.length} will you lose your role assignments.`, confirmText: 'Delete', danger: true }))) return;
    for (const id of sel) await portalAction('Remove User', ['ad', 'user', 'delete', '--id', id], { quiet: true });
    setSel([]);
  };
  return (
    <>
      <CommandBar
        items={[
          { label: 'New user', icon: 'add', onClick: () => openPane({ title: 'Create new user', render: () => <NewUser /> }) },
          { label: 'Delete', icon: 'delete', disabled: !sel.length, onClick: del },
        ]}
      />
      <input className="input" style={{ maxWidth: 320, marginBottom: 10 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <DataTable
        rows={list}
        rowKey={(u) => u.id}
        selectable
        selected={sel}
        onSelect={setSel}
        columns={[
          { key: 'n', title: 'Display Name', render: (u) => <b>{u.displayName}</b>, sort: (u) => u.displayName },
          { key: 'u', title: 'Main User Name', render: (u) => u.userPrincipalName },
          { key: 't', title: 'User type', render: (u) => (u.userType === 'Member' ? 'Member' : 'Guest') },
          { key: 'j', title: 'Job title', render: (u) => u.jobTitle ?? '' },
          { key: 'g', title: 'Groups', render: (u) => s.groups.filter((g) => g.members.includes(u.id)).map((g) => g.displayName).join(', ') },
          { key: 'r', title: 'Azure roles', render: (u) => listRoleAssignments({ assignee: u.id }).length },
        ]}
      />
    </>
  );
}

function GroupMembers({ groupId }: { groupId: string }) {
  const s = useCloud();
  const g = s.groups.find((x) => x.id === groupId);
  const [add, setAdd] = useState('');
  if (!g) return null;
  const candidates = [...s.users.map((u) => ({ id: u.id, label: `${u.displayName} (${u.userPrincipalName})` })), ...s.servicePrincipals.map((x) => ({ id: x.id, label: `${x.displayName} (service principal)` }))].filter((c) => !g.members.includes(c.id));
  const name = (id: string) => s.users.find((u) => u.id === id)?.displayName ?? s.servicePrincipals.find((x) => x.id === id)?.displayName ?? s.groups.find((x) => x.id === id)?.displayName ?? id;
  return (
    <div className="pane-body">
      <h3 className="section-title">Members ({g.members.length})</h3>
      <DataTable
        rows={g.members}
        rowKey={(id) => id}
        columns={[
          { key: 'n', title: 'Name', render: (id) => name(id) },
          { key: 'x', title: '', render: (id) => <button className="btn small" onClick={() => portalAction('Remove member', ['ad', 'group', 'member', 'remove', '-g', g.id, '--member-id', id], { success: 'Member removed' })}>Remove</button> },
        ]}
        empty="The group has no members."
      />
      <div className="row" style={{ marginTop: 12, gap: 8 }}>
        <div style={{ flex: 1 }}>
          <Select value={add} onChange={setAdd} options={[{ value: '', label: 'Add Member...' }, ...candidates.map((c) => ({ value: c.id, label: c.label }))]} />
        </div>
        <button className="btn primary" disabled={!add} onClick={() => portalAction('Add member', ['ad', 'group', 'member', 'add', '-g', g.id, '--member-id', add], { success: 'Aggregate member' }).then(() => setAdd(''))}>
          Add
        </button>
      </div>
      <h3 className="section-title">Azure roles assigned to the group</h3>
      <DataTable rows={listRoleAssignments({ assignee: g.id })} rowKey={(a) => a.id} columns={[{ key: 'r', title: 'Role', render: (a) => a.roleDefinitionName }, { key: 's', title: 'Scope', render: (a) => <span className="mono small">{a.scope}</span> }]} empty="No assigned roles." />
    </div>
  );
}

function Groups() {
  const s = useCloud();
  return (
    <>
      <CommandBar items={[{ label: 'New group', icon: 'add', onClick: () => openPane({ title: 'New group', render: () => <NewGroup /> }) }]} />
      <DataTable
        rows={s.groups}
        rowKey={(g) => g.id}
        columns={[
          { key: 'n', title: 'Name', render: (g) => <a onClick={() => openPane({ title: g.displayName, subtitle: 'Security group', render: () => <GroupMembers groupId={g.id} /> })}>{g.displayName}</a> },
          { key: 'd', title: 'Description', render: (g) => g.description ?? '' },
          { key: 'm', title: 'Members', render: (g) => g.members.length },
          { key: 'c', title: 'Created', render: (g) => relTime(g.createdAt) },
          { key: 'x', title: '', render: (g) => <button className="btn small" onClick={async () => (await confirmDialog({ title: 'Remove Group', message: `Delete ${g.displayName}?`, confirmText: 'Delete', danger: true })) && portalAction('Remove Group', ['ad', 'group', 'delete', '-g', g.id], { success: 'Deleted group' })}>Delete</button> },
        ]}
        empty="There are no groups."
      />
    </>
  );
}

function AppDetails({ appId }: { appId: string }) {
  const s = useCloud();
  const app = s.apps.find((a) => a.appId === appId);
  const [secret, setSecret] = useState<string | null>(null);
  if (!app) return null;
  return (
    <div className="pane-body">
      <Essentials
        left={[
          ['Application ID (customer)', app.appId],
          ['Object ID', app.id],
        ]}
        right={[
          ['Directory Id (tenant)', s.tenant.id],
          ['Created', formatDate(app.createdAt)],
        ]}
      />
      <h3 className="section-title">Certificates and secrets</h3>
      <DataTable rows={app.passwordCredentials} rowKey={(c) => c.keyId} columns={[{ key: 'd', title: 'Description', render: (c) => c.displayName }, { key: 'h', title: 'Value', render: (c) => `${c.hint}••••••••` }, { key: 'e', title: 'Expires', render: (c) => formatDate(c.endDateTime) }]} empty="No customer secrets." />
      <div className="btn-row" style={{ marginTop: 10 }}>
        <button
          className="btn"
          onClick={async () => {
            const r = await portalAction('New customer secret', ['ad', 'app', 'credential', 'reset', '--id', app.appId, '--append', '--display-name', 'portal'], { quiet: true });
            if (r?.json?.password) setSecret(r.json.password);
          }}
        >
          New customer secret
        </button>
      </div>
      {secret ? (
        <Callout kind="warn" title="Copy the value now: will not be shown again">
          <div className="row" style={{ gap: 8, marginTop: 6 }}>
            <span className="mono">{secret}</span>
            <CopyButton text={secret} />
          </div>
        </Callout>
      ) : null}
      <h3 className="section-title">Confederate credentials</h3>
      <DataTable rows={app.federatedCredentials} rowKey={(f) => f.name} columns={[{ key: 'n', title: 'Name', render: (f) => f.name }, { key: 'i', title: 'Issuer', render: (f) => <span className="small">{f.issuer}</span> }, { key: 's', title: 'Subject', render: (f) => <span className="small">{f.subject}</span> }]} empty="No federated credentials (OIDC)." />
    </div>
  );
}

function Apps() {
  const s = useCloud();
  const [name, setName] = useState('');
  return (
    <>
      <Callout>
        A <b>application register</b> defines an identity for an application (customer ID). <b>service principal</b> (business application) is the one that receives roles in Azure. Pipelines use service entities to deploy (service connections).
      </Callout>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <input className="input" style={{ maxWidth: 300 }} placeholder="Name of the new application" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={!name} onClick={() => portalAction('Register application', ['ad', 'app', 'create', '--display-name', name], { success: `Deployment ${name} registered` }).then(() => setName(''))}>
          New registration
        </button>
      </div>
      <DataTable
        rows={s.apps}
        rowKey={(a) => a.id}
        columns={[
          { key: 'n', title: 'Display Name', render: (a) => <a onClick={() => openPane({ title: a.displayName, subtitle: 'Application register', width: 680, render: () => <AppDetails appId={a.appId} /> })}>{a.displayName}</a> },
          { key: 'i', title: 'Application ID (customer)', render: (a) => <span className="mono small">{a.appId}</span> },
          { key: 'c', title: 'Created', render: (a) => relTime(a.createdAt) },
          { key: 's', title: 'Secrets', render: (a) => a.passwordCredentials.length },
          { key: 'x', title: '', render: (a) => <button className="btn small" onClick={async () => (await confirmDialog({ title: 'Remove Application', message: `Delete ${a.displayName} And your service principal?`, confirmText: 'Delete', danger: true })) && portalAction('Remove Application', ['ad', 'app', 'delete', '--id', a.appId], { success: 'Deleted application' })}>Delete</button> },
        ]}
        empty="There are no application records."
      />
      <div style={{ marginTop: 14 }}>
        <CliBox cmd={`az ad sp create-for-rbac --name sp-pipeline --role Contributor --scopes /subscriptions/${s.currentSubscriptionId}/resourceGroups/<group>`} />
      </div>
    </>
  );
}

function EnterpriseApps() {
  const s = useCloud();
  const [filter, setFilter] = useState('all');
  const list = s.servicePrincipals.filter((x) => filter === 'all' || (filter === 'mi' ? x.servicePrincipalType === 'ManagedIdentity' : x.servicePrincipalType === 'Application'));
  return (
    <>
      <div style={{ width: 280, marginBottom: 10 }}>
        <Select
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All applications' },
            { value: 'app', label: 'Applications' },
            { value: 'mi', label: 'Managed identities' },
          ]}
        />
      </div>
      <DataTable
        rows={list}
        rowKey={(x) => x.id}
        columns={[
          { key: 'n', title: 'Name', render: (x) => <b>{x.displayName}</b> },
          { key: 't', title: 'Type', render: (x) => (x.servicePrincipalType === 'ManagedIdentity' ? 'Managed identity' : 'Deployment') },
          { key: 'a', title: 'Application ID', render: (x) => <span className="mono small">{x.appId}</span> },
          { key: 'o', title: 'Object ID', render: (x) => <span className="mono small">{x.id}</span> },
          { key: 'r', title: 'Azure roles', render: (x) => listRoleAssignments({ assignee: x.id }).map((a) => a.roleDefinitionName).join(', ') || '—' },
        ]}
        empty="No service principals."
      />
    </>
  );
}

function Overview() {
  const s = useCloud();
  return (
    <>
      <Essentials
        left={[
          ['Name', labLabel(s.tenant.displayName)],
          ['Tenant ID', s.tenant.id],
          ['Primary domain', s.tenant.domain],
        ]}
        right={[
          ['Users', String(s.users.length)],
          ['Groups', String(s.groups.length)],
          ['Applications', String(s.apps.length)],
        ]}
      />
      <Callout>
        Microsoft Entra ID (formerly Azure Active Directory) is Azure's identity service: <b>authenticates</b> Azure roles (RBAC) <b>authorize</b> (what you can do) about subscriptions, resource groups and resources.
      </Callout>
    </>
  );
}

export function EntraPage({ section }: { section: string }) {
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'users', label: 'Users', icon: 'people', group: 'Manage' },
    { id: 'groups', label: 'Groups', icon: 'people', group: 'Manage' },
    { id: 'apps', label: 'App registrations', icon: 'key', group: 'Manage' },
    { id: 'enterprise', label: 'Enterprise applications', icon: 'all', group: 'Manage' },
  ];
  const body = section === 'users' ? <Users /> : section === 'groups' ? <Groups /> : section === 'apps' ? <Apps /> : section === 'enterprise' ? <EnterpriseApps /> : <Overview />;
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Microsoft Entra ID' }]} icon="entra" title="Microsoft Entra ID" subtitle="Tenant" menu={menu} active={section || 'overview'} hrefFor={(id) => `#/entra${id === 'overview' ? '' : '/' + id}`}>
      {body}
    </BladeLayout>
  );
}

export const _unused = { Checkbox };
