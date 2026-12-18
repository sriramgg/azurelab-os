import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/engine/providers';
import '../src/shell/pipelines';
import { getState } from '../src/engine/store';
import { approveStage, commitFile, createBranch, createPipeline, createPullRequest, prPolicyStatus, queueRun, rerunFailedStages } from '../src/engine/services/devops';
import { canUse, deploymentBlock, parseBranches, startReleaseLab } from '../src/engine/services/devopsChecks';
import type { DevOpsProject, PipelineRun } from '../src/engine/types';

const user = 'Lab student';
let p: DevOpsProject;
const run = (branch = 'main') => queueRun(p, p.pipelines[0], branch, 'manual', user);
async function wait(r: PipelineRun, status: string) {
  await vi.waitFor(() => {
    if (r.status !== status) throw new Error([r.status, r.error, ...r.stages.flatMap(s => s.jobs.flatMap(j => j.steps.flatMap(t => t.log)))].join('\n'));
  }, { timeout: 3500, interval: 20 });
}
beforeEach(() => {
  getState().settings.speed = 'instant';
  p = startReleaseLab(user);
});

describe('DevOps settings and guided releases', () => {
  it('keeps existing names and resources intact when starting a new exercise', () => {
    const other = startReleaseLab(user);
    expect(other.name).not.toBe(p.name);
    expect(p.runs).toEqual([]);
    expect(other.workItems[0].links?.[0].kind).toBe('commit');
  });

  it('checks branch and approval, preserves a build across rejection and retry', async () => {
    const env = p.environments[0];
    env.allowedBranches = parseBranches('refs/heads/main');
    env.requireApproval = true;
    env.pipelineIds = [p.pipelines[0].id];
    const denied = run('feature/banner');
    await wait(denied, 'failed');
    expect(denied.error).toContain('Branch control');
    expect(denied.stages[0].status).toBe('succeeded');
    expect(env.deployments).toHaveLength(0);
    const r = run();
    await wait(r, 'waiting');
    const step = r.stages[0].jobs[0].steps[0];
    approveStage(p, r.id, 'Deploy', false, user);
    await wait(r, 'failed');
    expect(r.error).toContain('rejected');
    rerunFailedStages(p, r.id);
    await wait(r, 'waiting');
    approveStage(p, r.id, 'Deploy', true, user);
    await wait(r, 'succeeded');
    expect(r.stages[0].jobs[0].steps[0]).toBe(step);
    expect(r.artifacts.website['index.html']).toContain('Storefront');
    expect(env.deployments[0].runId).toBe(r.id);
  }, 15000);

  it('handles restrictions and a protected default branch', async () => {
    const env = p.environments[0];
    expect(canUse(env, p.pipelines[0])).toBe(true);
    env.pipelineIds = [];
    const r = run();
    await wait(r, 'failed');
    expect(r.error).toContain('Pipeline permissions');
    env.pipelineIds.push(p.pipelines[0].id);
    env.requireProtection = true;
    const reason = () => deploymentBlock(p, p.pipelines[0], 'refs/heads/main', env);
    expect(reason()).toContain('branch policy');
    p.repos[0].policies = { minReviewers: 1 };
    expect(reason()).toBeUndefined();
    for (const ref of ['main', 'refs/heads/', 'refs/heads/*', 'refs/heads/main,']) expect(() => parseBranches(ref)).toThrow();
    expect(parseBranches('refs/heads/main, refs/heads/feature/banner')).toHaveLength(2);
  });

  it('does not transfer permissions when a pipeline is deleted and replaced', () => {
    const [old] = p.pipelines.splice(0);
    p.environments[0].pipelineIds = [old.id];
    const next = createPipeline(p, old.name, p.repos[0], old.yamlPath);
    expect(canUse(p.environments[0], next)).toBe(false);
  });

  it('rechecks access when a pending approval is granted', async () => {
    p.environments[0].requireApproval = true;
    const r = run();
    await wait(r, 'waiting');
    p.environments[0].pipelineIds = [];
    approveStage(p, r.id, 'Deploy', true, user);
    await wait(r, 'failed');
    expect(r.error).toContain('Pipeline permissions');
    expect(p.environments[0].deployments).toHaveLength(0);
  });

  it('blocks restricted variable groups before starting any job', async () => {
    p.variableGroups[0].pipelineIds = [];
    const r = run();
    await wait(r, 'failed');
    expect(r.error).toMatch(/web-config.*authorized/);
    expect(r.stages).toHaveLength(0);
  });

  it('blocks unauthorized service connection inputs before running tasks', async () => {
    p.serviceConnections.push({id:'1',name:'demo',type:'azurerm',authScheme:'ServicePrincipal',createdAt:'',isReady:true,pipelineIds:[]});
    commitFile(p,p.repos[0],'main','azure-pipelines.yml','trigger: none\nsteps:\n- task: AzureCLI@2\n  inputs:\n    azureSubscription: demo', 'Test connection',user);
    const r = run();
    await wait(r, 'failed');
    expect(r.error).toMatch(/demo.*not authorized/);
    expect(r.stages).toHaveLength(0);
  });

  it('applies explicit CI only to implicit triggers, rejects invalid manual inputs', async () => {
    p.pipelineSettings = { explicitCI: true, parametersOnly: true };
    const repo = p.repos[0];
    const put = (trigger: string) => commitFile(p, repo, 'main','azure-pipelines.yml',trigger+'steps:\n- script: echo ok', 'Test CI',user);
    put('');
    expect(p.runs).toHaveLength(0);
    expect(() => queueRun(p,p.pipelines[0],'main','manual',user,{region:'wrong'})).toThrow(/Queue-time/);
    expect(() => run('missing')).toThrow(/not found/);
    put('trigger: [main]\n');
    expect(p.runs).toHaveLength(1);
    await wait(p.runs[0],'succeeded');
    p.pipelineSettings.explicitCI = false;
    put('');
    await wait(p.runs[0],'succeeded');
    expect(p.runs).toHaveLength(2);
  });

  it('requires fresh PR validation whenever the source changes', async () => {
    const repo = p.repos[0];
    commitFile(p,repo,'main','validation.yml','trigger: none\nsteps:\n- script: echo ok','Add tests',user);
    const pl = createPipeline(p,'Validate',repo,'validation.yml');
    createBranch(repo,'feature/test','main');
    repo.policies = {minReviewers:0,buildValidationPipelineId:pl.id};
    const edit = () => commitFile(p,repo,'feature/test','test.txt',String(p.runs.length),'Edit',user);
    edit();
    const pr = createPullRequest(p,repo,'feature/test','main','Test','',user);
    await wait(p.runs[0],'succeeded');
    expect(prPolicyStatus(p,pr).ok).toBe(true);
    edit();
    expect(prPolicyStatus(p,pr).ok).toBe(false);
    await wait(p.runs[0],'succeeded');
    expect(prPolicyStatus(p,pr).ok).toBe(true);
  });
});
