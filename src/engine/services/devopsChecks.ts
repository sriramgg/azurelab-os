import type { DevOpsProject, DevOpsEnvironment, Pipeline } from '../types';
import { branchProtected, commitFile, createBranch, createEnvironment, createPipeline, createProject, createWorkItem, findProject } from './devops';

// Absent lists preserve the open access of existing projects. An empty list denies all.
export function canUse(resource: { pipelineIds?: string[] }, pipeline: Pipeline) {
  return resource.pipelineIds === undefined || resource.pipelineIds.includes(pipeline.id);
}

export function parseBranches(input: string) {
  const refs = input.split(',').map(x => x.trim());
  for (const ref of refs) {
    if (!/^refs\/heads\/[\w.-]+(?:\/[\w.-]+)*$/.test(ref) || ref.includes('..') || ref.slice('refs/heads/'.length).split('/').some(part => part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock'))) {
      throw new Error('Enter full branch names such as refs/heads/main, separated by commas. Wildcards are not supported.');
    }
  }
  return [...new Set(refs)];
}

export function deploymentBlock(project: DevOpsProject, pipeline: Pipeline, source: string, env: DevOpsEnvironment) {
  if (!canUse(env, pipeline)) return `Pipeline permissions: ${pipeline.name} is not authorized for environment ${env.name}.`;
  if (env.deploymentFreeze) return `Deployment freeze: deployments to ${env.name} are temporarily blocked.`;
  if (env.allowedBranches && !env.allowedBranches.includes(source)) {
    return `Branch control: ${source} cannot deploy to ${env.name}. Allowed branches: ${env.allowedBranches.join(', ')}.`;
  }
  const repo = project.repos.find(r => r.id === pipeline.repoId);
  if (env.allowedBranches && (!repo || !Object.hasOwn(repo.branches, source.replace(/^refs\/heads\//, '')))) {
    return `Branch control: ${source} does not exist in the pipeline repository.`;
  }
  if (env.requireProtection && (!repo || !branchProtected(repo, source.replace(/^refs\/heads\//, '')))) {
    return `Branch control: ${source} needs a branch policy before it can deploy to ${env.name}.`;
  }
}

export const releaseYaml = `trigger:
  branches:
    include: [main]
pool:
  vmImage: ubuntu-latest
variables:
- group: web-config
stages:
- stage: Build
  jobs:
  - job: Package
    steps:
    - script: |
        set -e
        test -s index.html
        mkdir -p site
        cp index.html site/index.html
      displayName: Validate and package the home page
    - publish: site
      artifact: website
- stage: Deploy
  dependsOn: Build
  jobs:
  - deployment: Release
    environment: production
    strategy:
      runOnce:
        deploy:
          steps:
          - download: current
            artifact: website
          - script: |
              set -e
              test -s "$(Pipeline.Workspace)/website/index.html"
              echo "Verified website for $(region)"
            displayName: Verify the release artifact
`;

// Create a separate, disposable project only on explicit learner action.
export function startReleaseLab(by: string) {
  let name = 'Release-lab';
  for (let n = 2; findProject(name); n++) name = 'Release-lab-' + n;
  const p = createProject(name, 'Practise releasing a static website through a protected environment.', by);
  const repo = p.repos[0];
  commitFile(p, repo, 'main', 'index.html', '<h1>Storefront</h1>', 'Create storefront', by);
  commitFile(p, repo, 'main', 'azure-pipelines.yml', releaseYaml, 'Package and verify website', by);
  const item = createWorkItem(p, 'User Story', 'Preview the new storefront headline', by);
  createBranch(repo, 'feature/banner', 'main');
  commitFile(p, repo, 'feature/banner', 'index.html', '<h1>Summer collection</h1>', `Update headline #${item.id}`, by);
  p.variableGroups.push({ id: '1', name: 'web-config', variables: { region: { value: 'centralindia', isSecret: false } } });
  const pl = createPipeline(p, 'Website delivery', repo, 'azure-pipelines.yml');
  p.releaseLab = { pipelineId: pl.id };
  createEnvironment(p, 'production', false, []);
  return p;
}
