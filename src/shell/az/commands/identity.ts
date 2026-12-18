// az ad / role / identity.
import { register, group, A, cliError, type Args, type AzCtx } from '../framework';
import { getState, changed } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { allRoleDefinitions, deleteResource, putResource } from '../../../engine/arm';
import { ciEq, guid } from '../../../engine/util';
import { flat, getRes, listInSub, op, requireRg } from '../helpers';
import {
  addAppSecret, addGroupMember, createAppRegistration, createCustomRole, createGroup, createRoleAssignment, createSpForRbac, createUser, deleteApp, deleteGroup,
  deleteRoleAssignments, deleteUser, ensureSpForApp, findApp, findGroup, findRoleDefinition, findSp, findUser, isDirectoryAdmin, listRoleAssignments,
  removeGroupMember, resolvePrincipal, roleAssignmentJson,
} from '../../../engine/services/identity';
import type { EntraGroup, EntraUser, ServicePrincipal } from '../../../engine/types';

group('ad', 'It administers entities of Microsoft Entra ID (formerly Azure AD).');
group('ad user', 'Manages users.');
group('ad group', 'Manage groups.');
group('ad group member', 'It administers group members.');
group('ad sp', 'It administers service entities.');
group('ad sp credential', 'Manages the credentials of a service principal.');
group('ad app', 'Manages application logs.');
group('ad app federated-credential', 'federated credentials (OIDC / workload identity).');
group('ad signed-in-user', 'Information about the user who has logged in.');
group('role', 'Manages Azure\'s role-based access control (RBAC).');
group('role assignment', 'Manages role assignments.');
group('role definition', 'Manages role definitions.');
group('identity', 'Manages user-assigned managed identities.');

const userJson = (u: EntraUser) => ({ '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users/$entity', businessPhones: [], displayName: u.displayName, givenName: null, id: u.id, jobTitle: u.jobTitle ?? null, mail: u.mail ?? null, mobilePhone: null, officeLocation: null, preferredLanguage: null, surname: null, userPrincipalName: u.userPrincipalName });
const groupJson = (g: EntraGroup) => ({ createdDateTime: g.createdAt, description: g.description ?? null, displayName: g.displayName, id: g.id, mail: null, mailEnabled: false, mailNickname: g.mailNickname, securityEnabled: g.securityEnabled, groupTypes: [], visibility: null });
const spJson = (sp: ServicePrincipal) => ({ accountEnabled: true, alternativeNames: sp.alternativeNames ?? [], appDisplayName: sp.servicePrincipalType === 'Application' ? sp.displayName : null, appId: sp.appId, appOwnerOrganizationId: getState().tenant.id, displayName: sp.displayName, id: sp.id, servicePrincipalNames: [sp.appId], servicePrincipalType: sp.servicePrincipalType, signInAudience: 'AzureADMyOrg' });

function requireAdmin(ctx: AzCtx) {
  if (!isDirectoryAdmin(ctx.principal)) {
    throw new ArmError('Authorization_RequestDenied', 'Insufficient privileges to complete the operation.', 403, 'Las operaciones de Microsoft Entra requieren un rol de directorio (p. ej. Administrador de usuarios). Tu sesión actual no lo tiene.');
  }
}

register({
  path: 'ad user create',
  summary: 'Create a Microsoft Entra ID user.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Name to show.', required: true }, { name: 'upn', opts: ['--user-principal-name'], help: 'UPN, p. ej. ana@<tu-dominio>.onmicrosoft.com', required: true }, { name: 'password', opts: ['--password'], help: 'Password (8+ characters, 3 categories).', required: true }, { name: 'force_change', opts: ['--force-change-password-next-sign-in'], help: 'Forces to change the password.', type: 'bool' }, { name: 'mail_nickname', opts: ['--mail-nickname'], help: 'Mail aliases.' }, { name: 'job_title', opts: ['--job-title'], help: 'Puesto.', hidden: true }, { name: 'department', opts: ['--department'], help: 'Departamento.', hidden: true }],
  examples: [{ title: 'Create a user.', cmd: 'az ad user create --display-name "Ana García" --user-principal-name ana@$(az ad signed-in-user show --query userPrincipalName -o tsv | cut -d@ -f2) --password "Lab-P@ssw0rd-2026"' }],
  table: (u: any) => ({ DisplayName: u.displayName, UserPrincipalName: u.userPrincipalName, Id: u.id }),
  run(a, ctx) {
    return userJson(createUser({ displayName: a.display_name, userPrincipalName: a.upn, password: a.password, jobTitle: a.job_title, department: a.department }, ctx.principal));
  },
});

register({
  path: 'ad user list',
  summary: 'List the users.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Filter by name to display (prefix).' }, { name: 'upn', opts: ['--upn'], help: 'Filter by UPN.' }, { name: 'filter', opts: ['--filter'], help: 'OData Filter.' }],
  table: (r: any[]) => r.map((u) => ({ DisplayName: u.displayName, UserPrincipalName: u.userPrincipalName, Id: u.id })),
  run(a) {
    return getState()
      .users.filter((u) => (!a.display_name || u.displayName.toLowerCase().startsWith(String(a.display_name).toLowerCase())) && (!a.upn || ciEq(u.userPrincipalName, a.upn)))
      .map(userJson);
  },
});

register({
  path: 'ad user show',
  summary: 'Displays a user.',
  args: [{ name: 'id', opts: ['--id'], help: 'Object ID or UPN.', required: true }],
  run(a) {
    const u = findUser(a.id);
    if (!u) throw new ArmError('Request_ResourceNotFound', `Resource '${a.id}' does not exist or one of its queried reference-property objects are not present.`, 404);
    return userJson(u);
  },
});

register({
  path: 'ad user update',
  summary: 'Updates a user.',
  args: [{ name: 'id', opts: ['--id'], help: 'Object ID or UPN.', required: true }, { name: 'display_name', opts: ['--display-name'], help: 'Name to show.' }, { name: 'password', opts: ['--password'], help: 'New password.' }, { name: 'account_enabled', opts: ['--account-enabled'], help: 'Account enabled.', type: 'bool' }],
  run(a, ctx) {
    requireAdmin(ctx);
    const u = findUser(a.id);
    if (!u) throw new ArmError('Request_ResourceNotFound', `Resource '${a.id}' does not exist.`, 404);
    if (a.display_name) u.displayName = a.display_name;
    if (a.password) u.password = a.password;
    if (a.account_enabled !== undefined) u.accountEnabled = a.account_enabled;
    changed();
    return undefined;
  },
});

register({
  path: 'ad user delete',
  summary: 'Removes a user.',
  args: [{ name: 'id', opts: ['--id'], help: 'Object ID or UPN.', required: true }],
  run(a, ctx) {
    deleteUser(a.id, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad user get-member-groups',
  summary: 'Groups to which a user belongs.',
  args: [{ name: 'id', opts: ['--id'], help: 'Object ID or UPN.', required: true }],
  run(a) {
    const u = findUser(a.id);
    if (!u) throw new ArmError('Request_ResourceNotFound', `Resource '${a.id}' does not exist.`, 404);
    return getState().groups.filter((g) => g.members.includes(u.id)).map((g) => ({ displayName: g.displayName, id: g.id }));
  },
});

register({
  path: 'ad signed-in-user show',
  summary: 'Displays the user who has logged in.',
  args: [],
  run(_a, ctx) {
    if (ctx.principal.type !== 'User') throw new ArmError('CliError', '/me request is only valid with delegated authentication flow.', 1, 'Has iniciado sesión con una entidad de servicio: usa "az ad sp show --id <appId>".');
    return userJson(getState().users.find((u) => u.id === ctx.principal.objectId)!);
  },
});

// ---------------------------------------------------------------- grupos

register({
  path: 'ad group create',
  summary: 'Create a security group.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Name to show.', required: true }, { name: 'mail_nickname', opts: ['--mail-nickname'], help: 'Alias (without spaces).', required: true }, { name: 'description', opts: ['--description'], help: 'Description.' }],
  table: (g: any) => ({ DisplayName: g.displayName, MailNickname: g.mailNickname, Id: g.id }),
  run(a, ctx) {
    return groupJson(createGroup({ displayName: a.display_name, mailNickname: a.mail_nickname, description: a.description }, ctx.principal));
  },
});

register({
  path: 'ad group list',
  summary: 'List the groups.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Filter by name.' }, { name: 'filter', opts: ['--filter'], help: 'OData Filter.' }],
  table: (r: any[]) => r.map((g) => ({ DisplayName: g.displayName, MailNickname: g.mailNickname, Id: g.id })),
  run(a) {
    return getState().groups.filter((g) => !a.display_name || g.displayName.toLowerCase().startsWith(String(a.display_name).toLowerCase())).map(groupJson);
  },
});

register({
  path: 'ad group show',
  summary: 'Show a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Name or Object ID.', required: true }],
  run(a) {
    const g = findGroup(a.group);
    if (!g) throw new ArmError('Request_ResourceNotFound', `Group '${a.group}' not found.`, 404);
    return groupJson(g);
  },
});

register({
  path: 'ad group delete',
  summary: 'Take out a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Name or Object ID.', required: true }],
  run(a, ctx) {
    deleteGroup(a.group, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad group member add',
  summary: 'Add a member to a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Name or Object ID of the group.', required: true }, { name: 'member_id', opts: ['--member-id'], help: 'Objective ID of the member (user, group or service principal).', required: true }],
  examples: [{ title: 'Add a user to a group.', cmd: 'az ad group member add -g devs --member-id $(az ad user show --id ana@contoso.onmicrosoft.com --query id -o tsv)' }],
  run(a, ctx) {
    addGroupMember(a.group, a.member_id, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad group member remove',
  summary: 'Remove a member from a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Group.', required: true }, { name: 'member_id', opts: ['--member-id'], help: 'Object ID of the member.', required: true }],
  run(a, ctx) {
    removeGroupMember(a.group, a.member_id, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad group member list',
  summary: 'List members of a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Group.', required: true }],
  table: (r: any[]) => r.map((m) => ({ DisplayName: m.displayName, Type: m['@odata.type'], Id: m.id })),
  run(a) {
    const g = findGroup(a.group);
    if (!g) throw new ArmError('Request_ResourceNotFound', `Group '${a.group}' not found.`, 404);
    const s = getState();
    return g.members.map((id) => {
      const u = s.users.find((x) => x.id === id);
      if (u) return { '@odata.type': '#microsoft.graph.user', ...userJson(u) };
      const sp = s.servicePrincipals.find((x) => x.id === id);
      if (sp) return { '@odata.type': '#microsoft.graph.servicePrincipal', ...spJson(sp) };
      const gg = s.groups.find((x) => x.id === id);
      return { '@odata.type': '#microsoft.graph.group', id, displayName: gg?.displayName ?? id };
    });
  },
});

register({
  path: 'ad group member check',
  summary: 'Checks whether an object is a member of a group.',
  args: [{ name: 'group', opts: ['--group', '-g'], help: 'Group.', required: true }, { name: 'member_id', opts: ['--member-id'], help: 'Object ID.', required: true }],
  run(a) {
    const g = findGroup(a.group);
    return { value: !!g?.members.includes(a.member_id) };
  },
});

// ---------------------------------------------------------------- entidades de servicio y apps

register({
  path: 'ad sp create-for-rbac',
  summary: 'Creates a service principal (secretly) and optionally assigns it a role. Highly used in CI/CD.',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'Name to show.' }, { name: 'role', opts: ['--role'], help: 'Role to assign (requires --scopes).' }, { name: 'scopes', opts: ['--scopes'], help: 'Role areas.', type: 'list' }, { name: 'years', opts: ['--years'], help: 'Years of secrecy validity.', type: 'int' }, { name: 'json_auth', opts: ['--json-auth', '--sdk-auth'], help: 'Output in the JSON format of the actions of GitHub (blue/login).', type: 'bool' }],
  examples: [{ title: 'SP with role Contributor in a resource group.', cmd: 'az ad sp create-for-rbac --name sp-pipeline --role Contributor --scopes /subscriptions/<sub>/resourceGroups/rg-lab' }],
  run(a, ctx) {
    const name = a.name ?? `azure-cli-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
    const r = createSpForRbac(name, a.role, a.scopes ?? [], ctx.principal);
    if (a.role) ctx.io.err(`Creating '${a.role}' role assignment under scope '${(a.scopes ?? []).join(', ')}'\n`);
    ctx.warn('The output includes credentials that you must protect. Be sure that you do not include these credentials in your code or check the credentials into your source control. For more information, see https://aka.ms/azadsp-cli');
    if (a.json_auth) return { clientId: r.appId, clientSecret: r.password, subscriptionId: ctx.subscriptionId, tenantId: r.tenant, activeDirectoryEndpointUrl: 'https://login.microsoftonline.com', resourceManagerEndpointUrl: 'https://management.azure.com/' };
    return { appId: r.appId, displayName: r.displayName, password: r.password, tenant: r.tenant };
  },
});

register({
  path: 'ad sp list',
  summary: 'List service entities.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Filter by name.' }, { name: 'all', opts: ['--all'], help: 'List all (including the identities administered).', type: 'bool' }, { name: 'show_mine', opts: ['--show-mine'], help: 'Only mine.', type: 'bool' }],
  table: (r: any[]) => r.map((s) => ({ DisplayName: s.displayName, Id: s.id, AppId: s.appId, CreatedDateTime: s.createdDateTime, Type: s.servicePrincipalType })),
  run(a, ctx) {
    if (!a.display_name && !a.all && !a.show_mine) ctx.warn('The result is not complete. You can still use \'--all\' to get all of them with long latency expected, or provide a filter through command arguments');
    return getState().servicePrincipals.filter((s) => (!a.display_name || s.displayName.toLowerCase().startsWith(String(a.display_name).toLowerCase())) && (a.all || a.display_name || s.servicePrincipalType === 'Application')).map((s) => ({ ...spJson(s), createdDateTime: s.createdAt }));
  },
});

register({
  path: 'ad sp show',
  summary: 'Shows a service principal.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId, Object ID or name.', required: true }],
  run(a) {
    const sp = findSp(a.id);
    if (!sp) throw new ArmError('Request_ResourceNotFound', `Service principal '${a.id}' doesn't exist`, 404);
    return spJson(sp);
  },
});

register({
  path: 'ad sp create',
  summary: 'Creates the service principal of an existing application registry.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId of the application log.', required: true }],
  run(a, ctx) {
    requireAdmin(ctx);
    const app = findApp(a.id);
    if (!app) throw new ArmError('Request_ResourceNotFound', `Application '${a.id}' not found.`, 404);
    const sp = ensureSpForApp(app);
    changed();
    return spJson(sp);
  },
});

register({
  path: 'ad sp delete',
  summary: 'Removes a service principal (and its application registry).',
  args: [{ name: 'id', opts: ['--id'], help: 'appId or Object ID.', required: true }],
  run(a, ctx) {
    const sp = findSp(a.id);
    if (!sp) throw new ArmError('Request_ResourceNotFound', `Service principal '${a.id}' doesn't exist`, 404);
    deleteApp(sp.appId, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad sp credential reset',
  summary: 'It generates a new secret for a service principal.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId.', required: true }, { name: 'append', opts: ['--append'], help: 'Keeps the existing secrets.', type: 'bool' }, { name: 'years', opts: ['--years'], help: 'Years.', type: 'int' }, { name: 'display_name', opts: ['--display-name'], help: 'Secret name.' }],
  run(a, ctx) {
    requireAdmin(ctx);
    const sp = findSp(a.id);
    const app = sp ? findApp(sp.appId) : undefined;
    if (!sp || !app) throw new ArmError('Request_ResourceNotFound', `Service principal '${a.id}' doesn't exist`, 404);
    if (!a.append) {
      sp.secrets = [];
      app.passwordCredentials = [];
    }
    const pwd = addAppSecret(app, a.display_name ?? 'rbac', a.years ?? 1);
    ctx.warn('The output includes credentials that you must protect.');
    return { appId: sp.appId, password: pwd, tenant: getState().tenant.id };
  },
});

register({
  path: 'ad app create',
  summary: 'Creates an application record.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Name to show.', required: true }, { name: 'sign_in_audience', opts: ['--sign-in-audience'], help: 'Audiencia.' }],
  run(a, ctx) {
    const app = createAppRegistration(a.display_name, ctx.principal);
    return { appId: app.appId, displayName: app.displayName, id: app.id, passwordCredentials: [], signInAudience: 'AzureADMyOrg', createdDateTime: app.createdAt };
  },
});

register({
  path: 'ad app list',
  summary: 'Lists the application records.',
  args: [{ name: 'display_name', opts: ['--display-name'], help: 'Filter by name.' }, { name: 'all', opts: ['--all'], help: 'Todas.', type: 'bool' }],
  table: (r: any[]) => r.map((x) => ({ DisplayName: x.displayName, Id: x.id, AppId: x.appId, CreatedDateTime: x.createdDateTime })),
  run(a) {
    return getState().apps.filter((x) => !a.display_name || x.displayName.toLowerCase().startsWith(String(a.display_name).toLowerCase())).map((x) => ({ appId: x.appId, displayName: x.displayName, id: x.id, createdDateTime: x.createdAt, passwordCredentials: x.passwordCredentials }));
  },
});

register({
  path: 'ad app show',
  summary: 'Displays an application log.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId or Object ID.', required: true }],
  run(a) {
    const x = findApp(a.id);
    if (!x) throw new ArmError('Request_ResourceNotFound', `Application '${a.id}' doesn't exist`, 404);
    return { appId: x.appId, displayName: x.displayName, id: x.id, createdDateTime: x.createdAt, passwordCredentials: x.passwordCredentials, federatedCredentials: x.federatedCredentials };
  },
});

register({
  path: 'ad app delete',
  summary: 'Removes an application record.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId or Object ID.', required: true }],
  run(a, ctx) {
    deleteApp(a.id, ctx.principal);
    return undefined;
  },
});

register({
  path: 'ad app credential reset',
  summary: 'It generates a client secret for an application record.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId.', required: true }, { name: 'append', opts: ['--append'], help: 'Keeps the existing ones.', type: 'bool' }, { name: 'display_name', opts: ['--display-name'], help: 'Name.' }],
  run(a, ctx) {
    requireAdmin(ctx);
    const app = findApp(a.id);
    if (!app) throw new ArmError('Request_ResourceNotFound', `Application '${a.id}' doesn't exist`, 404);
    return { appId: app.appId, password: addAppSecret(app, a.display_name ?? 'rbac'), tenant: getState().tenant.id };
  },
});

register({
  path: 'ad app federated-credential create',
  summary: 'Create a federated credential (OIDC) to use the application record without secrets.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId.', required: true }, { name: 'parameters', opts: ['--parameters'], help: 'JSON with name, issuer, subject and auditions (or @file).', type: 'json', required: true }],
  run(a, ctx) {
    requireAdmin(ctx);
    const app = findApp(a.id);
    if (!app) throw new ArmError('Request_ResourceNotFound', `Application '${a.id}' doesn't exist`, 404);
    const p = a.parameters;
    if (!p.name || !p.issuer || !p.subject) throw cliError('JSON must include name, issuer and subject.');
    app.federatedCredentials = [...app.federatedCredentials.filter((f) => f.name !== p.name), { name: p.name, issuer: p.issuer, subject: p.subject }];
    changed();
    return { audiences: p.audiences ?? ['api://AzureADTokenExchange'], description: p.description ?? null, id: guid(), issuer: p.issuer, name: p.name, subject: p.subject };
  },
});

register({
  path: 'ad app federated-credential list',
  summary: 'List the federated credentials.',
  args: [{ name: 'id', opts: ['--id'], help: 'appId.', required: true }],
  run(a) {
    const app = findApp(a.id);
    if (!app) throw new ArmError('Request_ResourceNotFound', `Application '${a.id}' doesn't exist`, 404);
    return app.federatedCredentials.map((f) => ({ ...f, audiences: ['api://AzureADTokenExchange'] }));
  },
});

// ---------------------------------------------------------------- role

const raTable = (r: any[]) => (Array.isArray(r) ? r : [r]).map((x: any) => ({ Principal: x.principalName, Role: x.roleDefinitionName, Scope: x.scope }));

function raScope(a: Args, ctx: AzCtx): string | undefined {
  if (a.scope) return a.scope;
  if (a.resource_group) return requireRg(ctx, a.resource_group).id;
  return undefined;
}

register({
  path: 'role assignment create',
  summary: 'It assigns a role to a user, group or service principal in an area.',
  args: [{ name: 'assignee', opts: ['--assignee'], help: 'UPN, appId, name or Object ID.' }, { name: 'assignee_object_id', opts: ['--assignee-object-id'], help: 'Object ID from the main one (avoids search in Graph).' }, { name: 'assignee_principal_type', opts: ['--assignee-principal-type'], help: 'Type of principal.', choices: ['User', 'Group', 'ServicePrincipal', 'ForeignGroup'] }, { name: 'role', opts: ['--role'], help: 'Role name or ID, e.g. "Reader".', required: true }, { name: 'scope', opts: ['--scope'], help: 'Scope: /subscriptions/<id>[/resourceGroups/<rg>[/providers/...]].' }, A.rg(false), { name: 'description', opts: ['--description'], help: 'Description.' }],
  examples: [
    { title: 'Reader in a resource group.', cmd: 'az role assignment create --assignee ana@contoso.onmicrosoft.com --role Reader -g rg-lab' },
    { title: 'AcrPull for AKS\'s identity.', cmd: 'az role assignment create --assignee-object-id <objectId> --assignee-principal-type ServicePrincipal --role AcrPull --scope <acrId>' },
  ],
  table: raTable,
  run(a, ctx) {
    const who = a.assignee_object_id ?? a.assignee;
    if (!who) throw cliError('usage error: --assignee STRING | --assignee-object-id GUID', undefined, true);
    let scope = raScope(a, ctx);
    if (!scope) {
      scope = `/subscriptions/${ctx.subscriptionId}`;
    }
    return roleAssignmentJson(createRoleAssignment({ assignee: who, role: a.role, scope }, ctx.principal));
  },
});

register({
  path: 'role assignment list',
  summary: 'List role assignments.',
  args: [{ name: 'assignee', opts: ['--assignee'], help: 'Filter by main.' }, { name: 'role', opts: ['--role'], help: 'Filter by role.' }, { name: 'scope', opts: ['--scope'], help: 'Filter by scope.' }, A.rg(false), { name: 'all', opts: ['--all'], help: 'Displays all subscription allowances and their children.', type: 'bool' }, { name: 'include_inherited', opts: ['--include-inherited'], help: 'It includes those inherited from higher realms.', type: 'bool' }, { name: 'include_groups', opts: ['--include-groups'], help: 'Includes those assigned to groups of the principal.', type: 'bool' }],
  table: raTable,
  run(a, ctx) {
    const scope = raScope(a, ctx);
    let list = listRoleAssignments({ assignee: a.assignee, role: a.role, scope, includeInherited: a.include_inherited, all: a.all });
    if (a.assignee && a.include_groups) {
      const p = resolvePrincipal(a.assignee);
      if (p) {
        const groups = getState().groups.filter((g) => g.members.includes(p.id)).map((g) => g.id);
        list = [...list, ...getState().roleAssignments.filter((r) => groups.includes(r.principalId))];
      }
    }
    if (a.all) list = getState().roleAssignments.filter((r) => r.scope.toLowerCase().startsWith(`/subscriptions/${ctx.subscriptionId}`.toLowerCase()) && list.includes(r));
    return list.map(roleAssignmentJson);
  },
});

register({
  path: 'role assignment delete',
  summary: 'Eliminates role assignments.',
  args: [{ name: 'assignee', opts: ['--assignee'], help: 'Principal.' }, { name: 'role', opts: ['--role'], help: 'Rol.' }, { name: 'scope', opts: ['--scope'], help: 'Scope.' }, A.rg(false), A.ids(), A.yes()],
  run(a, ctx) {
    if (!a.assignee && !a.role && !a.scope && !a.resource_group && !a.ids?.length) {
      throw cliError('Please provide at least one of these arguments: --assignee, --role, --scope, --resource-group or --ids', undefined, true);
    }
    const removed = deleteRoleAssignments({ assignee: a.assignee, role: a.role, scope: raScope(a, ctx), ids: a.ids }, ctx.principal);
    if (!removed.length) ctx.warn('No matched assignments were found to delete');
    return undefined;
  },
});

register({
  path: 'role definition list',
  summary: 'List definitions of roles.',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'Filter by role name.' }, { name: 'custom_role_only', opts: ['--custom-role-only'], help: 'Just custom roles.', type: 'bool' }, { name: 'scope', opts: ['--scope'], help: 'Scope.' }],
  table: (r: any[]) => r.map((d) => ({ Name: d.roleName, Type: d.roleType, Description: d.description })),
  run(a) {
    return allRoleDefinitions()
      .filter((d) => (!a.name || ciEq(d.roleName, a.name) || ciEq(d.name, a.name)) && (!a.custom_role_only || d.roleType === 'CustomRole'))
      .map((d) => ({ assignableScopes: d.assignableScopes, description: d.description, id: d.id, name: d.name, permissions: d.permissions, roleName: d.roleName, roleType: d.roleType, type: 'Microsoft.Authorization/roleDefinitions' }));
  },
});

register({
  path: 'role definition create',
  summary: 'Create a custom role from a JSON.',
  args: [{ name: 'role_definition', opts: ['--role-definition'], help: 'JSON or @file with name, description, actions, notactions, dataactions, assignables.', type: 'json', required: true }],
  examples: [{ title: 'Role to operate VMs.', cmd: 'az role definition create --role-definition @operador-vm.json' }],
  run(a, ctx) {
    const d = createCustomRole(a.role_definition, ctx.principal);
    return { assignableScopes: d.assignableScopes, description: d.description, id: d.id, name: d.name, permissions: d.permissions, roleName: d.roleName, roleType: d.roleType, type: 'Microsoft.Authorization/roleDefinitions' };
  },
});

register({
  path: 'role definition delete',
  summary: 'Removes a custom role.',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'Role name.', required: true }],
  run(a) {
    const d = findRoleDefinition(a.name);
    if (!d || d.roleType !== 'CustomRole') throw new ArmError('RoleDefinitionDoesNotExist', `Role '${a.name}' doesn't exist or is a built-in role.`, 404);
    const s = getState();
    if (s.roleAssignments.some((r) => r.roleDefinitionName === d.roleName)) throw new ArmError('RoleDefinitionHasAssignments', 'There are existing role assignments referencing role (code: RoleDefinitionHasAssignments).', 409);
    s.customRoles = s.customRoles.filter((r) => r !== d);
    changed();
    return undefined;
  },
});

// ---------------------------------------------------------------- identity

register({
  path: 'identity create',
  summary: 'Creates a managed identity assigned by the user.',
  args: [A.rg(), A.name('Nombre de la identidad.'), A.location(), A.tags()],
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    return flat(await putResource({ type: 'Microsoft.ManagedIdentity/userAssignedIdentities', name: a.name, location: a.location, tags: a.tags, properties: {} }, rg.name, op(ctx)));
  },
});

register({
  path: 'identity list',
  summary: 'Lists the identities administered.',
  args: [A.rg(false)],
  table: (r: any[]) => r.map((i) => ({ Name: i.name, ResourceGroup: i.resourceGroup, Location: i.location, ClientId: i.clientId, PrincipalId: i.principalId })),
  run: (a, ctx) => listInSub(ctx, 'Microsoft.ManagedIdentity/userAssignedIdentities', a.resource_group).map((r) => flat(r)),
});

register({
  path: 'identity show',
  summary: 'It shows a managed identity.',
  args: [A.rg(false), A.name('Nombre.', false), A.ids()],
  run: (a, ctx) => flat(getRes(ctx, a, 'Microsoft.ManagedIdentity/userAssignedIdentities')),
});

register({
  path: 'identity delete',
  summary: 'Eliminates a managed identity.',
  args: [A.rg(false), A.name('Nombre.', false), A.ids()],
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, 'Microsoft.ManagedIdentity/userAssignedIdentities').id, op(ctx));
    return undefined;
  },
});
