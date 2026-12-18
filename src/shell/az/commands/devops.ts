// az devops / repos / pipelines / boards (extensión azure-devops).
import { register, group, cliError, type Args, type AzCtx, type AzArg } from '../framework';
import { getState, changed } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { findResource } from '../../../engine/arm';
import { parseResourceId } from '../../../engine/ids';
import { ciEq } from '../../../engine/util';
import {
  approveStage, completePullRequest, createAzureRmConnection, createPipeline, createProject, createPullRequest, createRepo, createWorkItem, deleteProject,
  getProject, getRepo, importTemplate, org, orgUrl, queueRun, repoUrl, findRun, cancelRun, DEVOPS_HOST, linkWorkItems, unlinkWorkItem,
} from '../../../engine/services/devops';
import type { DevOpsProject } from '../../../engine/types';

group('devops', 'It administers Azure DevOps organizations.');
group('devops project', 'Manages team projects.');
group('devops service-endpoint', 'Manages service connections.');
group('devops service-endpoint azurerm', 'Azure Resource Manager service connections.');
group('repos', 'Administra Azure Repos.');
group('repos import', 'Imports repositories.');
group('repos pr', 'Administra pull requests.');
group('repos policy', 'It administers branch directives.');
group('repos policy approver-count', 'Minimum number of reviewers directive.');
group('repos policy build', 'Compilation Validation Directive.');
group('pipelines', 'Administra Azure Pipelines.');
group('pipelines runs', 'He administers pipeline executions.');
group('variable pipelines', 'Pipeline variables.');
group('variable-group pipelines', 'Groups of variables (Library).');
group('boards', 'Administra Azure Boards.');
group('boards work-item', 'Working elements.');

const orgArg: AzArg = { name: 'org', opts: ['--organization', '--org'], help: 'Organisation URL: https://dev.azure.com/<org>. By default, the one configured with az devops configure.' };
const projArg: AzArg = { name: 'project', opts: ['--project', '-p'], help: 'Project name. By default, the configured with az devops configures.' };

function project(ctx: AzCtx, a: Args): DevOpsProject {
  const o = a.org ?? ctx.sess.az.defaults.organization;
  if (o && !String(o).toLowerCase().includes(org().toLowerCase())) throw new ArmError('DevOpsError', `TF400813: The user is not authorized to access this resource. (Your simulated organization is ${orgUrl()})`, 401);
  return getProject(a.project ?? ctx.sess.az.defaults.project);
}

function who(ctx: AzCtx) {
  return ctx.principal.displayName ?? ctx.principal.name;
}

const projJson = (p: DevOpsProject) => ({ description: p.description, id: p.id, lastUpdateTime: p.createdAt, name: p.name, revision: 12, state: 'wellFormed', url: `${orgUrl()}/_apis/projects/${p.id}`, visibility: 'private' });

register({
  path: 'devops configure',
  summary: 'Sets the default values for Azure DevOps (organization and project).',
  noLogin: true,
  args: [{ name: 'defaults', opts: ['--defaults', '-d'], help: 'organization=https://dev.azure.com/<org> project=<project>', type: 'kv' }, { name: 'list', opts: ['--list', '-l'], help: 'Lists the settings.', type: 'bool' }],
  run(a, ctx) {
    if (a.list || !a.defaults) {
      ctx.io.out(`[defaults]\norganization = ${ctx.sess.az.defaults.organization ?? ''}\nproject = ${ctx.sess.az.defaults.project ?? ''}\n\n(Your simulated organization is ${orgUrl()})\n`);
      return undefined;
    }
    for (const [k, v] of Object.entries<string>(a.defaults)) ctx.sess.az.defaults[k] = v;
    ctx.sess.az.persist();
    return undefined;
  },
});

register({
  path: 'devops project create',
  summary: 'Create a computer project (includes an empty Git repository with the same name).',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'Project name.', required: true }, { name: 'description', opts: ['--description', '-d'], help: 'Description.' }, orgArg, { name: 'visibility', opts: ['--visibility'], help: 'Visibilidad.', choices: ['private', 'public'] }, { name: 'source_control', opts: ['--source-control', '-s'], help: 'Code control.', choices: ['git', 'tfvc'] }],
  examples: [{ title: 'Create a project.', cmd: 'az devops project create --name lab-devops --org https://dev.azure.com/<tu-org>' }],
  run: (a, ctx) => projJson(createProject(a.name, a.description ?? '', who(ctx))),
});

register({
  path: 'devops project list',
  summary: 'List the projects.',
  args: [orgArg],
  table: (r: any) => r.value.map((p: any) => ({ ID: p.id, Name: p.name, Visibility: p.visibility })),
  run: () => ({ continuationToken: null, value: getState().devops.projects.map(projJson) }),
});

register({
  path: 'devops project show',
  summary: 'Shows a project.',
  args: [{ name: 'project', opts: ['--project', '-p'], help: 'Project.', required: true }, orgArg],
  run: (a, ctx) => projJson(project(ctx, a)),
});

register({
  path: 'devops project delete',
  summary: 'Eliminates a project.',
  args: [{ name: 'id', opts: ['--id'], help: 'Project name.', required: true }, orgArg, { name: 'yes', opts: ['--yes', '-y'], help: 'Don\'t ask for confirmation.', type: 'bool' }],
  confirm: 'Are you sure you want to delete this project?',
  run(a) {
    deleteProject(a.id);
    return undefined;
  },
});

register({
  path: 'devops service-endpoint azurerm create',
  summary: 'Creates an Azure Resource Manager service connection with a service principal.',
  args: [{ name: 'name', opts: ['--name'], help: 'Connection name.', required: true }, { name: 'sp_id', opts: ['--azure-rm-service-principal-id'], help: 'service principal appId.', required: true }, { name: 'sub_id', opts: ['--azure-rm-subscription-id'], help: 'Subscription ID.', required: true }, { name: 'sub_name', opts: ['--azure-rm-subscription-name'], help: 'Subscription name.', required: true }, { name: 'tenant', opts: ['--azure-rm-tenant-id'], help: 'Go to the tenant\'s.', required: true }, projArg, orgArg],
  examples: [{ title: 'With the secret in the environment variable.', cmd: 'export AZURE_DEVOPS_EXT_AZURE_RM_SERVICE_PRINCIPAL_KEY=<secret>; az devops service-endpoint azurerm create --name sc-azure-lab --azure-rm-service-principal-id <appId> --azure-rm-subscription-id <sub> --azure-rm-subscription-name "Azure Lab - Development" --azure-rm-tenant-id <tenant>' }],
  async run(a, ctx) {
    const p = project(ctx, a);
    let secret = ctx.sess.env.AZURE_DEVOPS_EXT_AZURE_RM_SERVICE_PRINCIPAL_KEY;
    if (!secret && ctx.io.prompt) secret = await ctx.io.prompt('Azure RM service principal key: ', { secret: true });
    if (!ciEq(a.tenant, getState().tenant.id)) throw new ArmError('DevOpsError', `AADSTS90002: Tenant '${a.tenant}' not found.`, 400);
    const sc = createAzureRmConnection(p, { name: a.name, scope: `/subscriptions/${a.sub_id}`, subscriptionId: a.sub_id, automatic: false, appId: a.sp_id, secret }, ctx.principal);
    return { authorization: { parameters: { serviceprincipalid: sc.servicePrincipalAppId, tenantid: a.tenant }, scheme: 'ServicePrincipal' }, data: { subscriptionId: a.sub_id, subscriptionName: a.sub_name }, id: sc.id, isReady: true, name: sc.name, type: 'azurerm' };
  },
});

register({
  path: 'devops service-endpoint list',
  summary: 'List service connections.',
  args: [projArg, orgArg],
  table: (r: any[]) => r.map((x) => ({ Name: x.name, Type: x.type, IsReady: x.isReady, Id: x.id })),
  run: (a, ctx) => project(ctx, a).serviceConnections.map((s) => ({ id: s.id, name: s.name, type: s.type, isReady: s.isReady, authorization: { scheme: s.authScheme } })),
});

register({
  path: 'devops service-endpoint delete',
  summary: 'Removes a service connection.',
  args: [{ name: 'id', opts: ['--id'], help: 'Go or name.', required: true }, projArg, orgArg, { name: 'yes', opts: ['--yes', '-y'], help: 'No confirmation.', type: 'bool' }],
  run(a, ctx) {
    const p = project(ctx, a);
    p.serviceConnections = p.serviceConnections.filter((s) => s.id !== a.id && !ciEq(s.name, a.id));
    changed();
    return undefined;
  },
});

// ---------------------------------------------------------------- repos

const repoJson = (p: DevOpsProject, r: DevOpsProject['repos'][number]) => ({ defaultBranch: Object.keys(r.branches).length ? `refs/heads/${r.defaultBranch}` : null, id: r.id, isDisabled: false, name: r.name, project: { id: p.id, name: p.name }, remoteUrl: repoUrl(p, r), size: Object.keys(r.commits).length * 1024, sshUrl: `git@ssh.${DEVOPS_HOST}:v3/${org()}/${p.name}/${r.name}`, webUrl: `${orgUrl()}/${encodeURIComponent(p.name)}/_git/${encodeURIComponent(r.name)}` });

register({
  path: 'repos create',
  summary: 'Creates a Git repository.',
  args: [{ name: 'name', opts: ['--name'], help: 'Name.', required: true }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    return repoJson(p, createRepo(p, a.name));
  },
});

register({
  path: 'repos list',
  summary: 'List the repositories.',
  args: [projArg, orgArg],
  table: (r: any[]) => r.map((x) => ({ ID: x.id, Name: x.name, DefaultBranch: x.defaultBranch, Project: x.project.name })),
  run(a, ctx) {
    const p = project(ctx, a);
    return p.repos.map((r) => repoJson(p, r));
  },
});

register({
  path: 'repos show',
  summary: 'Displays a repository.',
  args: [{ name: 'repository', opts: ['--repository', '-r'], help: 'Name or id.', required: true }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    return repoJson(p, getRepo(p, a.repository));
  },
});

register({
  path: 'repos delete',
  summary: 'Removes a repository.',
  args: [{ name: 'id', opts: ['--id'], help: 'Go or name.', required: true }, projArg, orgArg, { name: 'yes', opts: ['--yes', '-y'], help: 'No confirmation.', type: 'bool' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.id);
    p.repos = p.repos.filter((x) => x !== r);
    changed();
    return undefined;
  },
});

register({
  path: 'repos import create',
  summary: 'Imports a Git repository into an empty repository.',
  args: [{ name: 'git_source_url', opts: ['--git-source-url', '--git-url'], help: 'Original URL (in simulator: https://github.com/azure-lab/app-node, web-estatica, iac-bicep or iac-terraform).', required: true }, { name: 'repository', opts: ['--repository', '-r'], help: 'Repository of destiny.' }, projArg, orgArg],
  examples: [{ title: 'Import example app.', cmd: 'az repos import create --git-source-url https://github.com/azure-lab/app-node --repository lab-devops' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.repository ?? p.name);
    importTemplate(p, r, a.git_source_url, who(ctx));
    return { detailedStatus: { allSteps: ['Processing request', 'Analyzing repository objects', 'Storing objects', 'Storing index file', 'Updating references'], currentStep: 6 }, parameters: { gitSource: { url: a.git_source_url } }, repository: repoJson(p, r), status: 'completed' };
  },
});

const prJson = (p: DevOpsProject, pr: DevOpsProject['pullRequests'][number]) => ({ codeReviewId: pr.id, createdBy: { displayName: pr.createdBy }, creationDate: pr.createdAt, description: pr.description, mergeStatus: pr.status === 'completed' ? 'succeeded' : 'queued', pullRequestId: pr.id, repository: { name: p.repos.find((r) => r.id === pr.repoId)?.name }, reviewers: pr.approvals.map((x) => ({ displayName: x, vote: 10 })), sourceRefName: `refs/heads/${pr.source}`, status: pr.status, targetRefName: `refs/heads/${pr.target}`, title: pr.title });

register({
  path: 'repos pr create',
  summary: 'Create a pull request.',
  args: [{ name: 'source_branch', opts: ['--source-branch', '-s'], help: 'Branch of origin.', required: true }, { name: 'target_branch', opts: ['--target-branch', '-t'], help: 'Target branch (default, default).' }, { name: 'title', opts: ['--title'], help: 'Title.' }, { name: 'description', opts: ['--description', '-d'], help: 'Description.', type: 'list' }, { name: 'repository', opts: ['--repository', '-r'], help: 'Repositorio.' }, projArg, orgArg, { name: 'auto_complete', opts: ['--auto-complete'], help: 'Automatically complete.', type: 'bool' }, { name: 'work_items', opts: ['--work-items'], help: 'Ids of work elements to link.', type: 'list' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.repository ?? p.name);
    const src = String(a.source_branch).replace('refs/heads/', '');
    return prJson(p, createPullRequest(p, r, src, (a.target_branch ?? r.defaultBranch).replace('refs/heads/', ''), a.title ?? `Merge ${src}`, (a.description ?? []).join('\n'), who(ctx), (a.work_items ?? []).map(Number)));
  },
});

register({
  path: 'repos pr list',
  summary: 'Pull request list.',
  args: [{ name: 'repository', opts: ['--repository', '-r'], help: 'Repositorio.' }, { name: 'status', opts: ['--status'], help: 'State.', choices: ['active', 'completed', 'abandoned', 'all'], default: 'active' }, projArg, orgArg],
  table: (r: any[]) => r.map((x) => ({ ID: x.pullRequestId, Created: x.creationDate, Creator: x.createdBy.displayName, Title: x.title, Status: x.status, Repository: x.repository.name })),
  run(a, ctx) {
    const p = project(ctx, a);
    return p.pullRequests.filter((x) => a.status === 'all' || x.status === a.status).map((x) => prJson(p, x));
  },
});

register({
  path: 'repos pr show',
  summary: 'Shows a pull request.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', type: 'int', required: true }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const pr = p.pullRequests.find((x) => x.id === a.id);
    if (!pr) throw new ArmError('DevOpsError', `TF401180: The requested pull request was not found.`, 404);
    return prJson(p, pr);
  },
});

register({
  path: 'repos pr set-vote',
  summary: 'Vote a pull request (approve, fix...).',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', type: 'int', required: true }, { name: 'vote', opts: ['--vote'], help: 'Voto.', choices: ['approve', 'approve-with-suggestions', 'reset', 'wait-for-author', 'reject'], required: true }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const pr = p.pullRequests.find((x) => x.id === a.id);
    if (!pr) throw new ArmError('DevOpsError', 'TF401180: The requested pull request was not found.', 404);
    const name = who(ctx);
    pr.approvals = pr.approvals.filter((x) => x !== name);
    if (a.vote.startsWith('approve')) pr.approvals.push(name);
    changed();
    return { displayName: name, vote: a.vote.startsWith('approve') ? 10 : a.vote === 'reject' ? -10 : 0 };
  },
});

register({
  path: 'repos pr update',
  summary: 'Update a pull request (e.g. --status completed to complete).',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', type: 'int', required: true }, { name: 'status', opts: ['--status'], help: 'New state.', choices: ['active', 'completed', 'abandoned'] }, { name: 'squash', opts: ['--squash'], help: 'Squash fusion.', type: 'bool' }, { name: 'transition_work_items', opts: ['--transition-work-items'], help: 'When completing, close (or resolve) the linked work elements.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    if (a.status === 'completed') return prJson(p, completePullRequest(p, a.id, who(ctx), !!a.squash, !!a.transition_work_items));
    const pr = p.pullRequests.find((x) => x.id === a.id);
    if (!pr) throw new ArmError('DevOpsError', 'TF401180: The requested pull request was not found.', 404);
    if (a.status) pr.status = a.status;
    changed();
    return prJson(p, pr);
  },
});

register({
  path: 'repos policy approver-count create',
  summary: 'Requires a minimum number of reviewers to merge into a branch.',
  args: [{ name: 'repository_id', opts: ['--repository-id'], help: 'Repository (id or name).', required: true }, { name: 'branch', opts: ['--branch'], help: 'Protected branch.', required: true }, { name: 'minimum_approver_count', opts: ['--minimum-approver-count'], help: 'Minimum reviewers.', type: 'int', required: true }, { name: 'creator_vote_counts', opts: ['--creator-vote-counts'], help: 'The author\'s vote counts.', type: 'bool' }, { name: 'blocking', opts: ['--blocking'], help: 'Bloqueante.', type: 'bool' }, { name: 'enabled', opts: ['--enabled'], help: 'Enabled.', type: 'bool' }, { name: 'allow_downvotes', opts: ['--allow-downvotes'], help: 'Allow negative votes.', type: 'bool' }, { name: 'reset_on_source_push', opts: ['--reset-on-source-push'], help: 'Reset when you push.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.repository_id);
    r.policies = { ...(r.policies ?? { minReviewers: 0 }), minReviewers: a.minimum_approver_count };
    changed();
    return { id: 1, isBlocking: a.blocking !== false, isEnabled: a.enabled !== false, settings: { minimumApproverCount: a.minimum_approver_count, scope: [{ refName: `refs/heads/${a.branch}`, repositoryId: r.id }] }, type: { displayName: 'Minimum number of reviewers' } };
  },
});

register({
  path: 'repos policy build create',
  summary: 'Requires a pipeline to be completed correctly before merging (compilation validation).',
  args: [{ name: 'repository_id', opts: ['--repository-id'], help: 'Repositorio.', required: true }, { name: 'branch', opts: ['--branch'], help: 'Rama.', required: true }, { name: 'build_definition_id', opts: ['--build-definition-id'], help: 'I\'m from the pipeline.', required: true }, { name: 'display_name', opts: ['--display-name'], help: 'Name.' }, { name: 'blocking', opts: ['--blocking'], help: 'Bloqueante.', type: 'bool' }, { name: 'enabled', opts: ['--enabled'], help: 'Enabled.', type: 'bool' }, { name: 'queue_on_source_update_only', opts: ['--queue-on-source-update-only'], help: 'Just when you update.', type: 'bool' }, { name: 'manual_queue_only', opts: ['--manual-queue-only'], help: 'Just manual.', type: 'bool' }, { name: 'valid_duration', opts: ['--valid-duration'], help: 'Validity (minutes).' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.repository_id);
    if (!p.pipelines.some((x) => x.id === String(a.build_definition_id))) throw new ArmError('DevOpsError', `Pipeline ${a.build_definition_id} not found.`, 404);
    r.policies = { ...(r.policies ?? { minReviewers: 0 }), buildValidationPipelineId: String(a.build_definition_id) };
    changed();
    return { id: 2, isBlocking: true, isEnabled: true, settings: { buildDefinitionId: Number(a.build_definition_id), displayName: a.display_name ?? 'Build validation', scope: [{ refName: `refs/heads/${a.branch}`, repositoryId: r.id }] }, type: { displayName: 'Build' } };
  },
});

register({
  path: 'repos policy work-item-linking create',
  summary: 'It requires that pull requests to a branch have linked work elements.',
  args: [{ name: 'repository_id', opts: ['--repository-id'], help: 'Repositorio.', required: true }, { name: 'branch', opts: ['--branch'], help: 'Rama.', required: true }, { name: 'blocking', opts: ['--blocking'], help: 'Bloqueante.', type: 'bool' }, { name: 'enabled', opts: ['--enabled'], help: 'Enabled.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = getRepo(p, a.repository_id);
    r.policies = { ...(r.policies ?? { minReviewers: 0 }), requireLinkedWorkItem: a.enabled !== false };
    changed();
    return { id: 3, isBlocking: a.blocking !== false, isEnabled: a.enabled !== false, settings: { scope: [{ refName: `refs/heads/${a.branch}`, repositoryId: r.id }] }, type: { displayName: 'Work item linking' } };
  },
});

group('repos pr work-item', 'Working elements linked to a pull request.');

const prArg = (p: DevOpsProject, id: number) => {
  const pr = p.pullRequests.find((x) => x.id === id);
  if (!pr) throw new ArmError('DevOpsError', 'TF401180: The requested pull request was not found.', 404);
  return pr;
};
const wiJson = (p: DevOpsProject, id: number) => {
  const w = p.workItems.find((x) => x.id === id)!;
  return { fields: { 'System.State': w.state, 'System.Title': w.title, 'System.WorkItemType': w.type }, id: w.id, url: `${orgUrl()}/${encodeURIComponent(p.name)}/_apis/wit/workItems/${w.id}` };
};

register({
  path: 'repos pr work-item add',
  summary: 'Link work elements to a pull request.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id. from the pull request.', type: 'int', required: true }, { name: 'work_items', opts: ['--work-items'], help: 'Ids of the work elements.', type: 'list', required: true }, projArg, orgArg],
  examples: [{ title: 'Link story 12 to PR 3.', cmd: 'az repos pr work-item add --id 3 --work-items 12' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const pr = prArg(p, a.id);
    linkWorkItems(p, pr, a.work_items.map(Number));
    return (pr.workItems ?? []).map((id) => wiJson(p, id));
  },
});

register({
  path: 'repos pr work-item list',
  summary: 'Lists the working elements linked to a pull request.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id. from the pull request.', type: 'int', required: true }, projArg, orgArg],
  table: (r: any[]) => r.map((x) => ({ ID: x.id, Type: x.fields['System.WorkItemType'], Title: x.fields['System.Title'], State: x.fields['System.State'] })),
  run(a, ctx) {
    const p = project(ctx, a);
    return (prArg(p, a.id).workItems ?? []).map((id) => wiJson(p, id));
  },
});

register({
  path: 'repos pr work-item remove',
  summary: 'Unlinks working elements from a pull request.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id. from the pull request.', type: 'int', required: true }, { name: 'work_items', opts: ['--work-items'], help: 'Ids of the work elements.', type: 'list', required: true }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const pr = prArg(p, a.id);
    for (const id of a.work_items) unlinkWorkItem(p, pr, Number(id));
    return (pr.workItems ?? []).map((id) => wiJson(p, id));
  },
});

register({
  path: 'repos policy list',
  summary: 'List the branch directives.',
  args: [projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    return p.repos.filter((r) => r.policies).flatMap((r) => [...(r.policies!.minReviewers ? [{ type: 'Minimum number of reviewers', repository: r.name, minimumApproverCount: r.policies!.minReviewers }] : []), ...(r.policies!.buildValidationPipelineId ? [{ type: 'Build', repository: r.name, buildDefinitionId: r.policies!.buildValidationPipelineId }] : []), ...(r.policies!.requireLinkedWorkItem ? [{ type: 'Work item linking', repository: r.name }] : [])]);
  },
});

// ---------------------------------------------------------------- pipelines

const runJson = (p: DevOpsProject, r: DevOpsProject['runs'][number]) => ({ buildNumber: r.buildNumber, definition: { id: Number(r.pipelineId), name: r.pipelineName }, finishTime: r.finishedAt ?? null, id: Number(r.id), project: { name: p.name }, queueTime: r.queuedAt, reason: r.reason, requestedBy: { displayName: r.requestedBy }, result: r.status === 'succeededWithIssues' ? 'partiallySucceeded' : ['succeeded', 'failed', 'canceled'].includes(r.status) ? r.status : null, sourceBranch: r.sourceBranch, sourceVersion: r.sourceVersion, startTime: r.startedAt ?? null, status: ['succeeded', 'failed', 'canceled', 'succeededWithIssues'].includes(r.status) ? 'completed' : r.status === 'queued' ? 'notStarted' : 'inProgress', templateParameters: r.parameters ?? {}, url: `${orgUrl()}/${encodeURIComponent(p.name)}/_build/results?buildId=${r.id}` });

function pipelineArg(p: DevOpsProject, a: Args) {
  const pl = p.pipelines.find((x) => (a.id !== undefined && x.id === String(a.id)) || (a.name && ciEq(x.name, a.name)));
  if (!pl) throw new ArmError('DevOpsError', `There were no build definitions matching name "${a.name ?? a.id}" in project "${p.name}".`, 404);
  return pl;
}

register({
  path: 'pipelines create',
  summary: 'Create a YAML pipeline from a repository file.',
  args: [{ name: 'name', opts: ['--name'], help: 'Pipeline name.', required: true }, { name: 'repository', opts: ['--repository'], help: 'Repositorio.' }, { name: 'repository_type', opts: ['--repository-type'], help: 'Repository type.', choices: ['tfsgit', 'github'] }, { name: 'branch', opts: ['--branch'], help: 'Rama.' }, { name: 'yml_path', opts: ['--yml-path', '--yaml-path'], help: 'YAML route, e.g. /azure-pipelines.yml.' }, { name: 'skip_first_run', opts: ['--skip-first-run', '--skip-run'], help: 'Do not execute when creating.', type: 'bool' }, { name: 'description', opts: ['--description'], help: 'Description.' }, projArg, orgArg],
  examples: [{ title: 'Create and run a pipeline.', cmd: 'az pipelines create --name ci-app --repository lab-devops --branch main --repository-type tfsgit --yml-path /azure-pipelines.yml' }],
  run(a, ctx) {
    const p = project(ctx, a);
    if (a.repository_type === 'github') throw new ArmError('DevOpsError', 'The simulator only supports Azure Repos (tfsgit) repositories.', 400);
    const r = getRepo(p, a.repository ?? p.name);
    const pl = createPipeline(p, a.name, r, a.yml_path ?? 'azure-pipelines.yml', a.branch);
    const result: any = { id: Number(pl.id), name: pl.name, path: '\\', process: { yamlFilename: pl.yamlPath, type: 2 }, repository: { id: r.id, name: r.name, type: 'TfsGit' }, url: `${orgUrl()}/${encodeURIComponent(p.name)}/_build?definitionId=${pl.id}` };
    if (!a.skip_first_run) {
      const run = queueRun(p, pl, a.branch ?? r.defaultBranch, 'manual', who(ctx));
      ctx.io.err(`Queued pipeline run ${run.buildNumber} (id ${run.id}). Follow the execution in Azure DevOps > Pipelines.\n`);
    }
    return result;
  },
});

register({
  path: 'pipelines list',
  summary: 'Get the pipelines ready.',
  args: [projArg, orgArg, { name: 'name', opts: ['--name'], help: 'Filter by name.' }],
  table: (r: any[]) => r.map((x) => ({ ID: x.id, Path: x.path, Name: x.name, Status: x.queueStatus, 'Default Queue': 'Azure Pipelines' })),
  run(a, ctx) {
    return project(ctx, a).pipelines.filter((x) => !a.name || ciEq(x.name, a.name)).map((x) => ({ id: Number(x.id), name: x.name, path: '\\', queueStatus: 'enabled', revision: 1 }));
  },
});

register({
  path: 'pipelines show',
  summary: 'Show a pipeline.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.' }, { name: 'name', opts: ['--name'], help: 'Name.' }, projArg, orgArg, { name: 'open', opts: ['--open'], help: 'Open in the browser.', type: 'bool' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const pl = pipelineArg(p, a);
    if (a.open) ctx.sess.ui.openUrl?.(`#/devops/${encodeURIComponent(p.name)}/pipelines`);
    return { id: Number(pl.id), name: pl.name, process: { yamlFilename: pl.yamlPath }, variables: Object.fromEntries(Object.entries(pl.variables).map(([k, v]) => [k, { isSecret: v.isSecret, value: v.isSecret ? null : v.value }])) };
  },
});

register({
  path: 'pipelines run',
  summary: 'Line up a pipeline.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.' }, { name: 'name', opts: ['--name'], help: 'Name.' }, { name: 'branch', opts: ['--branch'], help: 'Rama.' }, { name: 'variables', opts: ['--variables'], help: 'Variables name=value.', type: 'kv' }, { name: 'parameters', opts: ['--parameters'], help: 'Parameters at run time name=value (those declared in parameters: YAML).', type: 'kv' }, projArg, orgArg, { name: 'open', opts: ['--open'], help: 'Abrir.', type: 'bool' }],
  examples: [{ title: 'Run in production by passing a parameter.', cmd: 'az pipelines run --name cd --branch main --parameters entorno=prod' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const pl = pipelineArg(p, a);
    const repo = p.repos.find((r) => r.id === pl.repoId)!;
    const params = Object.fromEntries(Object.entries<string>(a.parameters ?? {}).map(([k, v]) => [`parameters.${k}`, v]));
    const run = queueRun(p, pl, (a.branch ?? repo.defaultBranch).replace('refs/heads/', ''), 'manual', who(ctx), { ...(a.variables ?? {}), ...params });
    return runJson(p, run);
  },
});

register({
  path: 'pipelines delete',
  summary: 'Remove a pipeline.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', required: true }, projArg, orgArg, { name: 'yes', opts: ['--yes', '-y'], help: 'No confirmation.', type: 'bool' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const id = String(a.id);
    p.pipelines = p.pipelines.filter(x => x.id !== id);
    for (const resource of [...p.environments, ...p.serviceConnections, ...p.variableGroups]) {
      if (resource.pipelineIds) resource.pipelineIds = resource.pipelineIds.filter(value => value !== id);
    }
    if (p.releaseLab?.pipelineId === id) delete p.releaseLab;
    changed();
    return undefined;
  },
});

register({
  path: 'pipelines runs list',
  summary: 'List the executions.',
  args: [projArg, orgArg, { name: 'pipeline_ids', opts: ['--pipeline-ids'], help: 'Pipeline filter.', type: 'list' }, { name: 'top', opts: ['--top'], help: 'Maximum.', type: 'int' }, { name: 'result', opts: ['--result'], help: 'Resultado.' }],
  table: (r: any[]) => r.map((x) => ({ 'Run ID': x.id, Number: x.buildNumber, Status: x.status, Result: x.result, 'Pipeline ID': x.definition.id, 'Pipeline Name': x.definition.name, 'Source Branch': x.sourceBranch.replace('refs/heads/', ''), 'Queued Time': x.queueTime, Reason: x.reason })),
  run(a, ctx) {
    const p = project(ctx, a);
    let list = p.runs.filter((r) => !a.pipeline_ids || a.pipeline_ids.includes(r.pipelineId)).filter((r) => !a.result || r.status === a.result);
    if (a.top) list = list.slice(0, a.top);
    return list.map((r) => runJson(p, r));
  },
});

register({
  path: 'pipelines runs show',
  summary: 'Shows an execution.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id of execution.', required: true }, projArg, orgArg, { name: 'open', opts: ['--open'], help: 'Abrir.', type: 'bool' }],
  run(a, ctx) {
    const p = project(ctx, a);
    const r = findRun(p, a.id);
    if (a.open) ctx.sess.ui.openUrl?.(`#/devops/${encodeURIComponent(p.name)}/pipelines/runs/${r.id}`);
    return { ...runJson(p, r), stages: r.stages.map((s) => ({ name: s.name, status: s.status, jobs: s.jobs.map((j) => ({ name: j.displayName, status: j.status })) })) };
  },
});

register({
  path: 'pipelines runs cancel',
  summary: 'Cancel an execution.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', required: true }, projArg, orgArg],
  run(a, ctx) {
    cancelRun(project(ctx, a), a.id);
    return undefined;
  },
});

register({
  path: 'pipelines runs approve',
  summary: 'Approves (or rejects) the pending phase of an execution (simulator).',
  args: [{ name: 'id', opts: ['--id'], help: 'Id of execution.', required: true }, { name: 'stage', opts: ['--stage'], help: 'Fase.', required: true }, { name: 'reject', opts: ['--reject'], help: 'Rechazar.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    approveStage(project(ctx, a), a.id, a.stage, !a.reject, who(ctx));
    return undefined;
  },
});

register({
  path: 'pipelines variable create',
  summary: 'Creates a pipeline variable (optionally secret).',
  args: [{ name: 'pipeline_name', opts: ['--pipeline-name'], help: 'Pipeline.', required: true }, { name: 'name', opts: ['--name'], help: 'Name.', required: true }, { name: 'value', opts: ['--value'], help: 'Value.' }, { name: 'secret', opts: ['--secret'], help: 'Secreta.', type: 'bool' }, { name: 'allow_override', opts: ['--allow-override'], help: 'Allow to overwrite when executing.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const pl = pipelineArg(p, { name: a.pipeline_name });
    pl.variables[a.name] = { value: a.value ?? '', isSecret: !!a.secret };
    changed();
    return { [a.name]: { allowOverride: !!a.allow_override, isSecret: !!a.secret, value: a.secret ? null : a.value } };
  },
});

register({
  path: 'pipelines variable list',
  summary: 'Lists the variables of a pipeline.',
  args: [{ name: 'pipeline_name', opts: ['--pipeline-name'], help: 'Pipeline.', required: true }, projArg, orgArg],
  run(a, ctx) {
    const pl = pipelineArg(project(ctx, a), { name: a.pipeline_name });
    return Object.fromEntries(Object.entries(pl.variables).map(([k, v]) => [k, { isSecret: v.isSecret, value: v.isSecret ? null : v.value }]));
  },
});

register({
  path: 'pipelines variable-group create',
  summary: 'Creates a group of variables (Library).',
  args: [{ name: 'name', opts: ['--name'], help: 'Name.', required: true }, { name: 'variables', opts: ['--variables'], help: 'Variables name=value.', type: 'kv', required: true }, { name: 'authorize', opts: ['--authorize'], help: 'Authorize for all pipelines.', type: 'bool' }, projArg, orgArg],
  run(a, ctx) {
    const p = project(ctx, a);
    const previous = p.variableGroups.find(x => ciEq(x.name, a.name));
    const pipelineIds = a.authorize === true ? undefined : a.authorize === false ? [] : previous?.pipelineIds;
    const nextId = p.variableGroups.reduce((max, g) => Math.max(max, Number(g.id) || 0), 0) + 1;
    const vg = { id: previous?.id ?? String(nextId), name: a.name, pipelineIds, variables: Object.fromEntries(Object.entries<string>(a.variables).map(([k, v]) => [k, { value: v, isSecret: false }])) };
    p.variableGroups = [...p.variableGroups.filter((x) => !ciEq(x.name, a.name)), vg];
    changed();
    return { id: Number(vg.id), name: vg.name, variables: vg.variables };
  },
});

register({
  path: 'pipelines variable-group list',
  summary: 'Lists the groups of variables.',
  args: [projArg, orgArg],
  run: (a, ctx) => project(ctx, a).variableGroups.map((v) => ({ id: Number(v.id), name: v.name, variables: Object.fromEntries(Object.entries(v.variables).map(([k, x]) => [k, { isSecret: x.isSecret, value: x.isSecret ? null : x.value }])) })),
});

// ---------------------------------------------------------------- boards

register({
  path: 'boards work-item create',
  summary: 'Creates a work element.',
  args: [{ name: 'title', opts: ['--title'], help: 'Title.', required: true }, { name: 'type', opts: ['--type'], help: 'Guy.', required: true, choices: ['Epic', 'User Story', 'Task', 'Bug'] }, { name: 'assigned_to', opts: ['--assigned-to'], help: 'Assigned to.' }, projArg, orgArg],
  run(a, ctx) {
    const wi = createWorkItem(project(ctx, a), a.type, a.title, a.assigned_to);
    return { fields: { 'System.State': wi.state, 'System.Title': wi.title, 'System.WorkItemType': wi.type, 'System.AssignedTo': wi.assignedTo ?? null }, id: wi.id };
  },
});

register({
  path: 'boards work-item show',
  summary: 'Shows a work element.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', type: 'int', required: true }, orgArg, projArg],
  run(a, ctx) {
    const wi = project(ctx, a).workItems.find((w) => w.id === a.id);
    if (!wi) throw new ArmError('DevOpsError', `TF401232: Work item ${a.id} does not exist.`, 404);
    const p = project(ctx, a);
    // Relaciones "Development" como las de la API real (ArtifactLink a PR y commits).
    const relations = (wi.links ?? []).map((l) => ({ attributes: { name: l.kind === 'pr' ? 'Pull Request' : 'Fixed in Commit', comment: l.title }, rel: 'ArtifactLink', url: l.kind === 'pr' ? `vstfs:///Git/PullRequestId/${p.id}%2F${l.repo}%2F${l.id}` : `vstfs:///Git/Commit/${p.id}%2F${l.repo}%2F${l.id}` }));
    return { fields: { 'System.State': wi.state, 'System.Title': wi.title, 'System.WorkItemType': wi.type, ...(wi.assignedTo ? { 'System.AssignedTo': wi.assignedTo } : {}) }, id: wi.id, relations: relations.length ? relations : null };
  },
});

register({
  path: 'boards work-item update',
  summary: 'Updates a work item.',
  args: [{ name: 'id', opts: ['--id'], help: 'Id.', type: 'int', required: true }, { name: 'state', opts: ['--state'], help: 'State.', choices: ['New', 'Active', 'Resolved', 'Closed'] }, { name: 'title', opts: ['--title'], help: 'Title.' }, orgArg, projArg],
  run(a, ctx) {
    const wi = project(ctx, a).workItems.find((w) => w.id === a.id);
    if (!wi) throw new ArmError('DevOpsError', `TF401232: Work item ${a.id} does not exist.`, 404);
    if (a.state) wi.state = a.state;
    if (a.title) wi.title = a.title;
    changed();
    return { fields: { 'System.State': wi.state, 'System.Title': wi.title }, id: wi.id };
  },
});

export function _devopsUnused() {
  return { findResource, parseResourceId, cliError };
}
