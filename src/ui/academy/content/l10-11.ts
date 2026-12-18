// Niveles 10 y 11: Git y Azure Repos; Azure Pipelines (CI/CD).
import type { Level } from '../types';
import type { CheckCtx } from '../checks';
import type { DevOpsProject, DevOpsRepo, PipelineRun } from '../../../engine/types';
import { T, rgCheck, siteUrl, scLimitedTo } from './helpers';
import { pipelineParameters } from '../../../shell/pipelines';
import { commitFile } from '../../../engine/services/devops';
import { getState } from '../../../engine/store';

const proj = (c: CheckCtx) => c.project('lab-devops');
const repo = (c: CheckCtx): DevOpsRepo | undefined => proj(c)?.repos.find((r) => r.name.toLowerCase() === 'lab-devops') ?? proj(c)?.repos[0];
const headTree = (r: DevOpsRepo | undefined) => (r && r.branches[r.defaultBranch] ? r.commits[r.branches[r.defaultBranch]]?.tree ?? {} : {});
const recentRuns = (c: CheckCtx, p: DevOpsProject | undefined): PipelineRun[] => (p?.runs ?? []).filter((r) => new Date(r.queuedAt).getTime() >= c.since);
const allLogs = (r: PipelineRun) => r.stages.flatMap((s) => s.jobs.flatMap((j) => j.steps.flatMap((st) => st.log)));
const ok = (r: PipelineRun) => r.status === 'succeeded' || r.status === 'succeededWithIssues';
const localFile = (c: CheckCtx, name: string) => {
  const p = Object.keys(c.s.gitLocal).find((x) => /\/lab-devops$/i.test(x));
  return p ? c.file(`${p}/${name}`) : null;
};
const MARTA_ENV = '# Configuración del portátil de Marta\nAPP_ENV=portatil-marta\nDB_PASSWORD=Marta-1234!\n';

export const LEVEL10: Level = {
  id: 10,
  slug: 'git',
  title: 'Git and Azure Repos',
  subtitle: 'Version control, branches, pull requests and branch policies in Azure DevOps',
  icon: 'devops',
  skills: ['Git', 'clone/commit/push', 'Branches', 'Pull requests', 'Code review', 'Branch policies'],
  lessons: [
    {
      id: 'l10-git',
      title: 'Git in ten minutes',
      minutes: 9,
      body: `**Git** saves the history of your code as a series of **commits** (instantaneous). Everything that does a DevOps computer — application code, infrastructure (Bicep/Terraform), pipelines (YAML) — lives in Git.

## The three zones

\`\`\`
directorio de trabajo  --git add-->  área de preparación (staging)  --git commit-->  repositorio local  --git push-->  remoto (Azure Repos)
\`\`\`

## First steps

\`\`\`bash
git config --global user.name "{{name}}"
git config --global user.email "{{upn}}"

git clone https://.../_git/lab-devops      # copia el repositorio remoto
cd lab-devops
git status                                  # qué ha cambiado
git add server.js                           # preparar un fichero (o: git add .)
git commit -m "Cambia el saludo"            # crear el commit
git push                                    # enviarlo al remoto
git log --oneline                           # historia
git pull                                    # traer los cambios de otros
\`\`\`

## Good committees

- Small and with one purpose: "Add the /health route", not "multiple changes".
The *what* is seen in the diff; explains the *why*.
- Never upload secrets (passwords, keys, \`.env\`): use \`.gitignore\` and Key Vault (you will see it in the next lesson).

## When git push fails

\`\`\`
! [rejected]  main -> main (fetch first)
\`\`\`

Someone went up before you. Make \`git pull\` (which merges your changes with yours), resolve conflicts if there are and remake \`git push\`.`,
    },
    {
      id: 'l10-gitignore',
      title: '.gitignore: what should never reach the repository',
      minutes: 7,
      body: `A repository saves **forever** everything that goes up. So, before the first commit, a professional creates the \`.gitignore\`: the list of what Git must ignore.

## What goes up and what doesn't

| It goes up. | It never gets up. |
| --- | --- |
| Code, \`README.md\`, \`Dockerfile\`, \`azure-pipelines.yml\` | \`.env\` and other secrets |
| \`package.json\` **and** \`package-lock.json\` | \`node_modules/\` (reinstall with \`npm ci\`) |
| \`.env.example\` (variable names without values) | \`dist/\`, \`bin/\`, \`.venv/\` (generated) |
| \`*.tf\` and \`.terraform.lock.hcl\` | \`terraform.tfstate\` and \`.terraform/\` |
| \`.gitignore\`, \`.dockerignore\` | Private Keys (\`id_rsa\`, \`*.pem\`), \`*.log\` |

## A .gitignore for Node.js

\`\`\`text
node_modules/
.env
.env.*
!.env.example
npm-debug.log*
\`\`\`

The rules: \`/\` at the end = folder; \`*\` = any text; \`!\` = exception (here, "ignores .env.* minus .env.example").

## Check what Git ignores

\`\`\`bash
cd ~/lab-devops
git status --ignored          # «Ignored files»: lo que no se subirá
git check-ignore -v .env      # qué regla de qué fichero lo ignora
git add .env                  # Git se niega: «The following paths are ignored...»
\`\`\`

## The trap: what's already played out

The \`.gitignore\` **only affects files that are not yet in the repository**. If someone uploaded the \`.env\` (e.g. with \`git add -f\`), it will remain on each commit until you get it out:

\`\`\`bash
git rm --cached .env                         # deja de versionarlo; tu copia local se queda
git commit -m "Saca el .env del repositorio"
git push
git log --oneline -- .env                    # ...pero sigue en el historial
\`\`\`

Therefore, if a secret reaches a repository, ** changes** (it is broken): removing it from the last commit does not erase it from history.`,
    },
    {
      id: 'l10-ramas',
      title: 'Branches and pull requests',
      minutes: 8,
      body: `A **rama** is an independent line of work. The main branch (\`main\`) must be **always drop down**; the new work is done in characteristic branches.

\`\`\`bash
git checkout -b feature/nuevo-saludo   # crear rama y cambiarse a ella
# ...editar, add, commit...
git push -u origin feature/nuevo-saludo
git branch -a                          # ver ramas locales y remotas
git checkout main && git pull          # volver a main actualizado
\`\`\`

## Pull request (PR)

One **pull request** proposes to merge one branch into another. It is the heart of collaboration:

1. Climb your branch and open the PR (\`feature/x → main\`).
2. Your companions **check** the code, comment and **test**.
3. A **pipeline validation** compiles and executes the tests on the result of the merger.
4. When the directives are complied with, **complete** the PR (usually with *squash Merge*) and delete the branch.

\`\`\`bash
az repos pr create --source-branch feature/nuevo-saludo --target-branch main --title "Nuevo saludo"
az repos pr list -o table
az repos pr update --id <id> --status completed
\`\`\`

## Branch strategies

- **Trunk-based** (recommended for CI/CD): short branches (hours or days) which soon merge into \`main\`.
- **GitFlow**: \`develop\`, \`release/*\`, \`hotfix/*\` branches... heavier; useful with planned versions.`,
    },
    {
      id: 'l10-repos',
      title: 'Azure DevOps and branch policies',
      minutes: 7,
      body: `**Azure DevOps** is Microsoft's platform for the full cycle:

| Service | Why |
| --- | --- |
| **Boards** | Planning work (user stories, tasks, bugs) |
| **Repos** | Git repositories with PRs and directives |
| **Pipelines** | CI/CD with YAML |
| **Artifacts** | Paquetes (npm, NuGet, Maven...) |
| **Test Plans** | Manual and exploratory testing |

It is organized in **organization** (\`https://dev.azure.com/<org>\`) → **projects** → repos, pipelines, boards...

\`\`\`bash
az devops configure --defaults organization=https://dev.azure.com/<org> project=lab-devops
az devops project create --name lab-devops
az repos import create --git-source-url https://github.com/azure-lab/app-node --repository lab-devops
az repos show -r lab-devops --query remoteUrl -o tsv
\`\`\`

## Branch directives

Protect \`main\` so that **nobody** (not even you) does direct push:

- **Minimum number of reviewers**: the PR needs N approvals.
- **Compilation validation**: a pipeline must end well before merging.
- Other: linked work elements, comment resolution, type of merger...

With the active directives, a \`git push\` to main is rejected:

\`\`\`
! [remote rejected] main -> main (TF402455: Pushes to this branch are not permitted; you must use a pull request to update this branch.)
\`\`\`

That's exactly what you want: every change goes through review and pipeline.`,
    },
  ],
  exercises: [
    {
      id: 'e10-repo',
      title: 'Your first repository in Azure Repos',
      summary: 'Azure DevOps project, import and clone in Cloud Shell.',
      difficulty: 'Fácil',
      minutes: 10,
      scenario: 'The computer starts using Azure DevOps. Create the project, import the app code and clone it into your Cloud Shell.',
      steps: [
        { id: 'project', title: 'Create the lab-devops project in Azure DevOps', check: (c) => (proj(c) ? true : 'There is no lab-devops project.') },
        { id: 'import', title: 'Imports https://github.com/azure-lab/app-node into the lab-devops repository', check: (c) => (headTree(repo(c))['server.js'] ? true : 'The repository does not yet have app-node code.') },
        { id: 'config', title: 'Configure your name and mail in Git (git config --global)', check: (c) => (/name\s*=/.test(c.file('.gitconfig') ?? '') && /email\s*=/.test(c.file('.gitconfig') ?? '') ? true : 'user.name or user.email missing in ~/.gitconfig.') },
        { id: 'clone', title: 'Clone the repository in your Cloud Shell', check: (c) => (Object.keys(c.s.gitLocal).some((p) => /\/lab-devops$/i.test(p)) ? true : 'I can\'t find a local clone from the lab-devops repository.') },
      ],
      solution: `\`\`\`bash
az devops project create --name lab-devops
az devops configure --defaults project=lab-devops
az repos import create --git-source-url https://github.com/azure-lab/app-node --repository lab-devops
git config --global user.name "{{name}}"
git config --global user.email "{{upn}}"
cd ~ && git clone $(az repos show -r lab-devops --query remoteUrl -o tsv)
cd lab-devops && git log --oneline
\`\`\`
You can also do this from DevOps portal: **New project** → **Repos** → *Import*.`,
    },
    {
      id: 'e10-commit',
      title: 'Commit and push',
      summary: 'Change the code, commit and upload it to Azure Repos.',
      difficulty: 'Fácil',
      minutes: 8,
      scenario: 'Update the greeting in `server.js` to identify the maintainer, then upload the change.',
      steps: [
        { id: 'edit', title: 'Change the message from server.js to your local clone', check: (c) => { const p = Object.keys(c.s.gitLocal).find((x) => /\/lab-devops$/i.test(x)); const f = p ? c.file(`${p}/server.js`) : null; return f && !f.includes('"Hello from Azure Lab v1"') && !f.includes('"Hola desde Azure Lab v1"') ? true : 'server.js continues with the original message.'; } },
        { id: 'commit', title: 'Make a commit with a descriptive message', check: (c) => c.ran(/git commit/) || 'Run git add and git commit -m "..."' },
        { id: 'push', title: 'Turn it up with git push and check in Repos > Committees', check: (c) => { const r = repo(c); if (!r) return false; const head = r.commits[r.branches[r.defaultBranch]]; return head && !head.message.startsWith('Importado') && new Date(head.date).getTime() >= c.since - 1000 ? true : 'The last commit of main in Azure Repos is still that of import.'; } },
      ],
      solution: `\`\`\`bash
cd ~/lab-devops
sed -i 's/Azure Lab v1/Azure Lab · maintained by {{name}}/' server.js
git status
git add server.js
git commit -m "Personaliza el saludo de la portada"
git push
\`\`\``,
    },
    {
      id: 'e10-gitignore',
      title: 'Rescue: a .env in the repository',
      summary: 'Remove a secret from the repository without losing your copy, document the settings and check the history.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'Marta forced the upload of her `.env` (with `git add -f`) and now the database password is in `main`, in view of everyone cloned the repository. Get it out of there as a professional would. *(When you press Start, you simulate Marta\'s commit in lab-devops.)*',
      setup: () => {
        const p = getState().devops.projects.find((x) => x.name.toLowerCase() === 'lab-devops');
        const r = p?.repos.find((x) => x.name.toLowerCase() === 'lab-devops') ?? p?.repos[0];
        if (!p || !r || !r.branches[r.defaultBranch] || headTree(r)['.env'] !== undefined) return;
        try {
          commitFile(p, r, r.defaultBranch, '.env', MARTA_ENV, 'WIP configuración local', 'Marta García');
        } catch {
          /* main protegida: el escenario no se puede preparar */
        }
      },
      steps: [
        { id: 'pull', title: 'Bring Martha\'s commit (git pull) and check that the .env is in your clone', check: (c) => (c.ran(/git pull/) && localFile(c, '.env') !== null ? true : 'Run git pull in ~/lab-devops: Marta\'s .env should appear.') },
        { id: 'untrack', title: 'Stop tracking .env with git rm --cached, keep the local file, then commit and push', check: (c) => { if (headTree(repo(c))['.env'] !== undefined) return 'The .env is still in main at Azure Repos.'; return localFile(c, '.env') !== null ? true : 'You have also deleted your local copy: use git rm --cached to keep it.'; } },
        { id: 'check', title: 'Check with git check-ignore -v that now Git ignores the .env', check: (c) => c.ran(/git check-ignore/) || 'Run git check-ignore -v .env (while the file was versioned, it did not appear).' },
        { id: 'example', title: 'Upload a .env.example with variable names, without password', check: (c) => { const ex = headTree(repo(c))['.env.example']; if (ex === undefined) return 'There\'s no .env.example on main.'; if (ex.includes('Marta-1234!')) return 'The .env.example contains the real password! Leaves the values empty.'; return /DB_PASSWORD/.test(ex) ? true : 'The .env.example should document the variable DB_PASSWORD (valueless).'; } },
        { id: 'history', title: 'Check with git log -- .env that the password is still in history', check: (c) => c.ran(/git log\b.*--\s*\.env/) || 'Run git log --oneline -- .env' },
      ],
      solution: `\`\`\`bash
cd ~/lab-devops && git pull
cat .env                       # la contraseña de Marta, a la vista de todo el equipo
git rm --cached .env           # deja de versionarlo; tu copia local se queda
cat > .env.example <<'EOF'
# Copia este fichero como .env y rellena los valores (el .env no se sube a Git)
APP_ENV=local
DB_PASSWORD=
EOF
git add .env.example
git commit -m "Saca el .env del repositorio y añade .env.example"
git push
git check-ignore -v .env
git log --oneline -- .env
\`\`\``,
      wrapUp: 'The .env is no longer in main, but yes in the history: anyone can see it with git show. A professional gives the password for compromised and changes it immediately. Clearing the history (git filter-repo and a forced push) is possible, but it needs to be coordinated with the entire team and does not replace rotating the secret.',
    },
    {
      id: 'e10-pr',
      title: 'Feature Branch and pull request',
      summary: 'Work on a branch, open a PR and fill it out.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'You will add a `/version` route to the API, but without touching `main` directly: branch + pull request.',
      steps: [
        { id: 'branch', title: 'Create the feature/version branch and upload it', check: (c) => (Object.keys(repo(c)?.branches ?? {}).some((b) => b.startsWith('feature/')) ? true : 'There is no feature/... branch in Azure Repos.') },
        { id: 'pr', title: 'Open a pull request from feature/version to main', check: (c) => ((proj(c)?.pullRequests ?? []).some((p) => p.source.startsWith('feature/') && p.target === 'main') ? true : 'There is no PR from a feature/ to main branch.') },
        { id: 'complete', title: 'Complete (merge) pull request', check: (c) => ((proj(c)?.pullRequests ?? []).some((p) => p.source.startsWith('feature/') && p.status === 'completed') ? true : 'The PR is not yet complete.') },
        { id: 'pull', title: 'Go back to main in local and bring the changes with git pull', check: (c) => c.ran(/git pull/) || 'Ejecuta git checkout main && git pull' },
      ],
      solution: `\`\`\`bash
cd ~/lab-devops
git checkout -b feature/version
cat >> server.js <<'EOF'

app.get('/version', (req, res) => res.json({ version: '1.1.0' }));
EOF
git add . && git commit -m "Añade la ruta /version"
git push -u origin feature/version
az repos pr create --source-branch feature/version --target-branch main --title "Ruta /version"
az repos pr update --id $(az repos pr list --query "[0].pullRequestId" -o tsv) --status completed
git checkout main && git pull
\`\`\``,
    },
    {
      id: 'e10-policy',
      title: 'Protect the main branch',
      summary: 'Minimum reviewers directive and verification of rejection of a direct push.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'A partner uploaded a broken change directly to main.',
      steps: [
        { id: 'policy', title: 'Requires at least 1 master reviewer (Repos > Branch Directives)', check: (c) => ((repo(c)?.policies?.minReviewers ?? 0) >= 1 ? true : 'The main branch does not require reviewers.') },
        { id: 'rejected', title: 'Try git push directly to main and check that it is rejected', check: (c) => c.failed(/git push/) || 'Make a commit in main and run git push: it must fail with TF402455.' },
        { id: 'approved', title: 'Take the change for a PR, approve it and complete it', check: (c) => ((proj(c)?.pullRequests ?? []).some((p) => p.status === 'completed' && p.approvals.length >= 1 && new Date(p.createdAt).getTime() >= c.since - 1000) ? true : 'There are no recent PR approved and completed.') },
      ],
      solution: `In DevOps portal: **Repos → Branch directives** → *Require a minimum number of reviewers* = 1. Or with the CLI:

\`\`\`bash
az repos policy approver-count create --repository-id lab-devops --branch main --minimum-approver-count 1 --creator-vote-counts true --blocking true --enabled true --allow-downvotes false --reset-on-source-push false
cd ~/lab-devops
echo "# cambio directo" >> README.md && git commit -am "Cambio directo" && git push   # rechazado
git reset --hard HEAD~1
git checkout -b feature/readme && echo "# cambio revisado" >> README.md && git commit -am "Actualiza README"
git push -u origin feature/readme
az repos pr create --source-branch feature/readme --target-branch main --title "Actualiza README"
PR=$(az repos pr list --query "[0].pullRequestId" -o tsv)
az repos pr set-vote --id $PR --vote approve
az repos pr update --id $PR --status completed
\`\`\``,
      wrapUp: 'From now on, any change in main (including the YAML of the next level pipeline) must go through a branch and a PR. This is how professional teams work.',
    },
  ],
  quiz: [
    { q: 'What\'s `git add` doing?', options: ['Move the changes to the remote', 'Prepare changes for the next commit', 'Create a branch', 'Download Changes'], answer: 1, explain: 'git add mueve cambios al área de preparación (staging).' },
    { q: 'You add `.env` to the `.gitignore`, but the `.env` has already been uploaded before. What\'s up?', options: ['Git automatically deletes it from the repository', 'Continue to check until you git rm --cached .env (and continue in the history)', 'Figure', 'Git ignores it from now on in all previous commitments'], answer: 1, explain: 'The .gitignore only affects unversed files. And even if you take it out, the secret remains in the history: it needs to be rotated.' },
    { q: 'Which of these files YES should be uploaded to the repository?', options: ['node_modules/', '.env', 'package-lock.json', 'terraform.tfstate'], answer: 2, explain: 'package-lock.json fixes the exact versions of dependencies: without it, npm ci fails and each machine could install something different.' },
    { q: 'git push fails with "fetch first". What should you do?', options: ['Always run git push --force', 'Run git pull, resolve conflicts and push again', 'Delete Repository', 'Create another remote'], answer: 1, explain: 'Someone has moved up: integrate them with git pull and go back up. --force would overwrite their work.' },
    { q: 'What\'s a pull request for?', options: ['To download code', 'To propose, review and validate changes before merging them', 'To delete branches', 'To create projects'], answer: 1, explain: 'The PR is the automatic review and validation point before integrating into main.' },
    { q: 'With a directive of reviewers in main, a push straight to main...', options: ['It works if you\'re Owner.', 'Rejected (TF402455)', 'Create a PR automatically', 'Merges into another branch'], answer: 1, explain: 'The directives require the use of pull requests.' },
    { q: 'Which branch strategy best fits with CI/CD?', options: ['A branch per developer that never merges', 'Trunk-based: short branches that soon merge into main', 'Always work in main without branches', 'One branch per year'], answer: 1, explain: 'Short branches reduce conflicts and allow for frequent integration and deployment.' },
  ],
};

export const LEVEL11: Level = {
  id: 11,
  slug: 'pipelines',
  title: 'Azure Pipelines: CI/CD',
  subtitle: 'Continuous integration and delivery with YAML: artifacts, service connections, environments and approvals',
  icon: 'deployments',
  skills: ['YAML', 'CI', 'Artifacts', 'Service connections', 'CD', 'Environments', 'Approvals', 'Secrets', 'Templates', 'Parameters'],
  lessons: [
    {
      id: 'l11-ci',
      title: 'Continuous integration with YAML',
      minutes: 9,
      body: `A **pipeline** automates what you would do by hand: compile, test, package and deploy. In Azure Pipelines it is defined in a **YAML** file within the repository (*pipeline as code*): it is versioned and checked as the rest of the code.

## Anatomy

\`\`\`yaml
trigger:                 # cuándo se ejecuta: push a main
  branches:
    include: [ main ]

pool:
  vmImage: ubuntu-latest # agente hospedado por Microsoft (máquina nueva en cada ejecución)

variables:
  nodeVersion: '20.x'

stages:
- stage: Build
  jobs:
  - job: Build
    steps:
    - task: NodeTool@0
      inputs:
        versionSpec: $(nodeVersion)
    - script: |
        npm install
        npm test
      displayName: 'Instalar dependencias y probar'
\`\`\`

- **trigger**: CI. Each push to \`main\` launches an execution. (\`trigger: none\` = manual only.)
- **stages → jobs → steps**: phases group jobs; each job is executed in an agent; the steps are \`script\` (bash) or **tasks** (\`task: Nombre@versión\`).
- **variables** and the macro syntax \`$(nombre)\`. There are predefined variables: \`$(Build.BuildId)\`, \`$(Build.SourceBranch)\`, \`$(Build.ArtifactStagingDirectory)\`...

## Create the pipeline

DevOps portal → **Pipelines** → *New channeling* → Azure Repos Git → repository → YAML. Or with the CLI:

\`\`\`bash
az pipelines create --name ci-app --repository lab-devops --branch main --yml-path /azure-pipelines.yml
az pipelines runs list -o table
\`\`\`

If one step fails (output code other than 0), the job fails and you will see it in red in the **registers**. Always read the first \`##[error]\`.`,
    },
    {
      id: 'l11-cd',
      title: 'Artifacts, service connections and continuous deployment',
      minutes: 10,
      body: `## Artefactos

Each work is executed on a new machine: what you build in the stage **Build** disappears when finished... unless it **publiques** as an artifact. The phase **Deploy** downloads and deploys it.

\`\`\`yaml
- task: ArchiveFiles@2
  inputs:
    rootFolderOrFile: '$(System.DefaultWorkingDirectory)'
    includeRootFolder: false
    archiveFile: '$(Build.ArtifactStagingDirectory)/app.zip'
- publish: '$(Build.ArtifactStagingDirectory)/app.zip'
  artifact: drop
\`\`\`

> Beware of \`includeRootFolder: true\`: Put everything inside a folder and App Service does not find your \`package.json\`.

## Service connections

With what identity does the pipeline display in Azure? With a **service connection** (*Project settings → Service connections*): a service principal of Entra ID with a role (usually **Contributor**) in a specific **area**. Minimum privilege: Limit it to the application resource group.

## Despliegue

\`\`\`yaml
- stage: Deploy
  dependsOn: Build
  jobs:
  - deployment: DeployWeb
    environment: dev            # environment history and approvals
    strategy:
      runOnce:
        deploy:
          steps:
          - task: AzureWebApp@1
            inputs:
              azureSubscription: 'sc-azure-lab'    # nombre de la conexión de servicio
              appType: webAppLinux
              appName: '$(webAppName)'
              package: '$(Pipeline.Workspace)/drop/app.zip'
\`\`\`

In a *deployment job* artifacts are automatically downloaded into \`$(Pipeline.Workspace)/<artefacto>\`.

Other common tasks: \`AzureCLI@2\` (execute az with connection identity), \`AzureResourceManagerTemplateDeployment@3\` (ARM/Bicep), \`TerraformTaskV4@4\`, \`Docker@2\` (build and upload to ACR), \`KubernetesManifest@1\` (displace into AKS).`,
    },
    {
      id: 'l11-seguridad',
      title: 'Environments, approvals and secrets',
      minutes: 7,
      body: `## Environments and approvals

An **environment** (dev, test, prod) in Azure DevOps records what was deployed, when and from which execution. You can add **checks**: the most common one, a ** manual approval**. The phase unfolding in that environment stops ("Waiting approval") until an approver accepts it.

\`\`\`yaml
- stage: DeployProd
  dependsOn: DeployDev
  condition: and(succeeded(), eq(variables['Build.SourceBranch'], 'refs/heads/main'))
  jobs:
  - deployment: Prod
    environment: prod        # con aprobación configurada en Pipelines > Entornos
    strategy:
      runOnce:
        deploy:
          steps:
          - script: echo Desplegando en producción
\`\`\`

\`condition\` determines whether a stage runs (\`succeeded()\`, \`failed()\`, \`always()\`, \`eq(...)\`...).

## Secret variables

Never type passwords in the YAML. Options:

- **Secret variables of the pipeline** (*Edit → Variables → Keep this value secret*) or \`az pipelines variable create --secret true\`.
- **Groups of variables** (Library), optionally linked to **Key Vault**.
- The \`AzureKeyVault@2\` task downloads secrets from a warehouse as secret variables.

Secrets are **masked** (\`***\`) in records and **no** are displayed as environment variables automatically: they must be explicitly mapped:

\`\`\`yaml
- script: ./desplegar.sh
  env:
    API_KEY: $(apiKey)
\`\`\`

## The agent doesn't have your .env

Each execution starts on a clean machine that only contains ** what is in the commit**. Your \`.env\` is in the \`.gitignore\`, so in the agent it does not exist, and that is good: it forces all configuration to come from variables of the pipeline, groups of variables or Key Vault. If a build "works on my machine" but fails in the pipeline, it suspects first a file that is not in Git.

For the same reason, use \`npm ci\` instead of \`npm install\` in the pipeline: install exactly what \`package-lock.json\` says and fail if it is not in the repository.`,
    },
    {
      id: 'l11-plantillas',
      title: 'Templates and Parameters: Do not repeat YAML',
      minutes: 8,
      body: `When ten pipelines compile the same, copying and pasting steps is a trap: a change forces ten files to be played. **plants** extract those blocks to reusable files.

## Step template with parameters

\`\`\`yaml
# templates/build.yml
parameters:
- name: nodeVersion
  type: string
  default: '20.x'
- name: runTests
  type: boolean
  default: true

steps:
- task: NodeTool@0
  inputs:
    versionSpec: \${{ parameters.nodeVersion }}
- script: npm install
- \${{ if parameters.runTests }}:
  - script: npm test
\`\`\`

\`\`\`yaml
# azure-pipelines.yml
steps:
- template: templates/build.yml
  parameters:
    nodeVersion: '22.x'
\`\`\`

There are templates for **steps** (\`steps:\`), **jobs** (\`jobs:\`), **phases** (\`stages:\`) and **variable** (\`variables:\`). With \`extends:\` the entire pipeline inherits a template: thus a platform team imposes mandatory steps (e.g., a security scan) on all the pipes. Routes are related to the file that includes the template.

## Parameters at runtime

If the pipeline declares \`parameters:\` at the root, the **Run Pipeline** panel displays a form with lists and checkboxes and the CLI accepts \`--parameters\`:

\`\`\`yaml
parameters:
- name: entorno
  type: string
  default: dev
  values: [dev, prod]
\`\`\`

\`\`\`bash
az pipelines run --name plantillas --parameters entorno=prod
\`\`\`

## Three syntax, three moments

| Sintaxis | Assessed | Typical use |
|---|---|---|
| \`\${{ parameters.x }}\` | When **compile** the YAML, before running | Templates, \`if\` and \`each\` that change the structure |
| \`$(variable)\` | Just before you run every step | Values in scripts and tasks |
| \`$[ variables.x ]\` | In time of execution, in conditions | \`condition:\` and calculated variables |

The parameters have **type** (string, number, boolean, object, stepList...) and are validated: if you pass one that the template does not declare, the pipeline fails with *Unexpected parameter*. In the detail of an execution, the full **YAML** tab shows the result of replacing templates and expressions.`,
    },
  ],
  exercises: [
    {
      id: 'e11-ci',
      title: 'Continuous integration pipeline',
      summary: 'A YAML Pipeline that installs dependencies and executes tests on each push.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Every time someone uploads code to `lab-devops` you want to know in minutes if the tests pass. Create a CI Pipeline.',
      steps: [
        { id: 'yaml', title: 'Adds to the repository a YAML running npm install and npm test (e.g. ci.yml)', detail: 'You can use the *New channeling → Node.js* wizard from the DevOps portal, or create the file in your clone and upload it (with PR if you protected main).', check: (c) => (Object.entries(headTree(repo(c))).some(([k, v]) => /\.ya?ml$/.test(k) && /npm test/.test(v)) ? true : 'There is no YAML in main running npm test.') },
        { id: 'pipeline', title: 'Create the pipeline from that YAML', check: (c) => ((proj(c)?.pipelines ?? []).some((p) => /npm test/.test(headTree(repo(c))[p.yamlPath] ?? '')) ? true : 'There is no pipeline using a YAML with npm test.') },
        { id: 'run', title: 'Get a correct execution', check: (c) => (recentRuns(c, proj(c)).some(ok) ? true : 'There is still no correct execution (check the records if you have failed).') },
        { id: 'trigger', title: 'Make a change, bring it up to main and check that the pipeline launches itself (CI)', check: (c) => (recentRuns(c, proj(c)).some((r) => r.reason === 'individualCI' && ok(r)) ? true : 'There is no correct execution triggered by CI (area: IndividualCI).') },
      ],
      solution: `In your clone:

\`\`\`bash
cd ~/lab-devops && git checkout main && git pull
cat > ci.yml <<'EOF'
trigger:
- main

pool:
  vmImage: ubuntu-latest

steps:
- task: NodeTool@0
  inputs:
    versionSpec: '20.x'
- script: |
    npm install
    npm test
  displayName: 'npm install y npm test'
EOF
git checkout -b feature/ci && git add ci.yml && git commit -m "Pipeline de CI" && git push -u origin feature/ci
# PR + aprobación + completar (si main está protegida), después:
az pipelines create --name ci --repository lab-devops --branch main --yml-path /ci.yml
\`\`\`
Then any changes to main automatically launch the pipeline.`,
    },
    {
      id: 'e11-cd',
      title: 'Continuous deployment in App Service',
      summary: 'Service connection + Pipeline Build/Deploy with device to a web app.',
      difficulty: 'Difícil',
      minutes: 25,
      scenario: 'Now the pipeline must also **displace** the app in Azure. The repository already brings `azure-pipelines.yml` with the Build and Deploy phases; you just have to prepare Azure and connect it.',
      steps: [
        { id: 'app', title: 'Create rg-nivel11 with a Linux plan and a Node 20 web app', check: (c) => (rgCheck(c, 'rg-nivel11') === true ? (c.site('rg-nivel11') ? true : 'There is no web app in rg-nivel11.') : rgCheck(c, 'rg-nivel11')) },
        { id: 'sc', title: 'Creates the sc-azure-lab (Azure Resource Manager) service connection limited to rg-nivel11', check: (c) => { const sc = proj(c)?.serviceConnections.find((x) => x.name === 'sc-azure-lab'); if (!sc) return 'There is no sc-azure-lab connection in lab-devops.'; return scLimitedTo(c, sc, 'rg-nivel11') ? true : 'The connection must have as scope the resource group rg-nivel11 (minimum privilege).'; } },
        { id: 'yaml', title: 'Put the name of your web app on webAppName of azure-pipelines.yml (in main)', check: (c) => { const y = headTree(repo(c))['azure-pipelines.yml'] ?? ''; const s = c.site('rg-nivel11'); return s && y.includes(`webAppName: '${s.name}'`) || (s && y.includes(`webAppName: ${s.name}`)) ? true : 'Main\'s azure-pipelines.yml does not have webAppName with the name of your web app.'; } },
        { id: 'run', title: 'Run the pipeline until the Build and Deploy phases are finished well', check: (c) => (recentRuns(c, proj(c)).some((r) => ok(r) && r.stages.some((s) => s.name === 'Deploy' && s.status === 'succeeded')) ? true : 'There is no recent execution with the right Deploy phase.') },
        { id: 'http', title: 'Check that the web app serves the application deployed by the pipeline', check: (c) => { const s = c.site('rg-nivel11'); return s && s.data?.content?.by === 'VSTS' && c.httpOk(siteUrl(s)) ? true : 'The web app does not yet have an Azure Pipelines display that responds.'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel11 -l westeurope
az appservice plan create -g rg-nivel11 -n plan-cd --sku B1 --is-linux
APP=app-cd-$RANDOM
az webapp create -g rg-nivel11 -p plan-cd -n $APP --runtime "NODE:20-lts"
\`\`\`
1. DevOps Portal → **Project Settings → Service Connections → New**: Azure Resource Manager, *Application Registration (automatic)*, scope **Resource Group** = rg-nivel11, name \`sc-azure-lab\`.
2. In your clone, edit \`azure-pipelines.yml\`: \`webAppName: '<your app>'\` and upload it (branch and PR if main is protected).
3. **Pipelines → New channeling** → lab-devops → *existing YAML file* → \`/azure-pipelines.yml\` → **Save and execute**.

\`\`\`bash
az pipelines create --name cd-app --repository lab-devops --branch main --yml-path /azure-pipelines.yml
curl https://$APP.azurewebsites.net
\`\`\``,
      wrapUp: 'If the Deploy phase fails with "Resource doesn\'t exist", check the name of the app and have the connection access to your resource group: the pipeline only sees what its identity can see.',
    },
    {
      id: 'e11-approvals',
      title: 'Production with manual approval',
      summary: 'Prod environment with approval and a phase that awaits your approval.',
      difficulty: 'Difícil',
      minutes: 15,
      scenario: 'Management demands that nothing be produced without a person approving it. Add a DeployProd phase with approval.',
      steps: [
        { id: 'env', title: 'Creates prod environment and requires approval (Pipelines > Environments)', check: (c) => (proj(c)?.environments.find((e) => e.name.toLowerCase() === 'prod')?.requireApproval ? true : 'The prod environment does not exist or requires approval.') },
        { id: 'yaml', title: 'Adds to the YAML a phase with a deployment job in environment: prod', check: (c) => (Object.entries(headTree(repo(c))).some(([k, v]) => /\.ya?ml$/.test(k) && /environment:\s*['"]?prod/.test(v)) ? true : 'No main YAML has a deployment job with environment: prod.') },
        { id: 'wait', title: 'Run the pipeline and observe the "Waiting for approval" phase', check: (c) => (recentRuns(c, proj(c)).some((r) => r.stages.some((s) => s.approval?.environment?.toLowerCase() === 'prod')) ? true : 'No recent execution has requested approval for prod.') },
        { id: 'approve', title: 'Approves deployment and leaves implementation to end well', check: (c) => (recentRuns(c, proj(c)).some((r) => ok(r) && r.stages.some((s) => s.approval?.status === 'approved')) ? true : 'There is no execution approved and completed correctly.') },
      ],
      solution: `Adds at the end of \`azure-pipelines.yml\` (branch and PR):

\`\`\`yaml
  - stage: DeployProd
    displayName: 'Production'
    dependsOn: Deploy
    jobs:
      - deployment: Prod
        environment: 'prod'
        strategy:
          runOnce:
            deploy:
              steps:
                - script: echo "Desplegando la versión $(Build.BuildNumber) en producción"
\`\`\`
In **Pipelines → Environments** creates \`prod\` and marks *Require approval*. Run the pipeline: Production phase stops; press **Approve** in execution (or \`az pipelines runs approve --id <id> --stage DeployProd\`).`,
    },
    {
      id: 'e11-secret',
      title: 'Secrets in the pipeline',
      summary: 'A secret variable masked in the records and mapped with env.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'One step of the pipeline needs a API key. Keep it secret and use it without it appearing in the records.',
      steps: [
        { id: 'var', title: 'Create a secret variable apiKey in a pipeline', check: (c) => ((proj(c)?.pipelines ?? []).some((p) => Object.entries(p.variables).some(([k, v]) => k.toLowerCase() === 'apikey' && v.isSecret)) ? true : 'No pipeline has an apiKey secret variable.') },
        { id: 'env', title: 'Use it in one step by mapping it with env: (e.g. API_KEY: $(apiKey))', check: (c) => (Object.entries(headTree(repo(c))).some(([k, v]) => /\.ya?ml$/.test(k) && /env:\s*\n\s+\w+:\s*\$\(apiKey\)/i.test(v)) ? true : 'No main map $(apiKey) YAML with env:.') },
        {
          id: 'masked',
          title: 'Run the pipeline and check that the value appears as *** in records',
          check: (c) => {
            const p = proj(c);
            const pls = (p?.pipelines ?? []).filter((x) => Object.entries(x.variables).some(([k, v]) => k.toLowerCase() === 'apikey' && v.isSecret));
            const secrets = pls.map((x) => Object.entries(x.variables).find(([k]) => k.toLowerCase() === 'apikey')![1].value).filter(Boolean);
            const good = recentRuns(c, p).some((r) => {
              if (!ok(r) || !pls.some((x) => x.id === r.pipelineId)) return false;
              const lines = r.stages.flatMap((s) => s.jobs.flatMap((j) => j.steps.filter((st) => !/^(Checkout|Initialize|Finalize)/.test(st.name)).flatMap((st) => st.log)));
              return lines.some((l) => l.includes('***') && !l.startsWith('##[command]')) && !allLogs(r).some((l) => secrets.some((sec) => l.includes(sec)));
            });
            return good ? true : 'There is no recent correct pipeline execution with apiKey in which one step shows the masked secret (***).';
          },
        },
      ],
      solution: `\`\`\`bash
az pipelines variable create --pipeline-name ci --name apiKey --value "sk-12345-secreto" --secret true
\`\`\`
And in the YAML (branch and PR):

\`\`\`yaml
- script: |
    echo "Usando la clave: $API_KEY"
    test -n "$API_KEY" && echo "La clave llegó al script"
  displayName: 'Usar el secreto'
  env:
    API_KEY: $(apiKey)
\`\`\``,
      wrapUp: 'Note that the value appears as *** even if you print it: Azure Pipelines masks secrets in records.',
    },
    {
      id: 'e11-plantillas',
      title: 'Templates and parameters at runtime',
      summary: 'Extract the build steps to a reusable template and choose the environment when running.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Each computer copies and pastes the same build steps into its pipelines. Remove them to a **plant with parameters** in `lab-devops` and create a pipeline that uses it and ask, when running it, in which environment to deploy.',
      steps: [
        { id: 'tpl', title: 'Adds to main a template of templates/ with at least one parameter', detail: 'For example `templates/build.yml` with `parameters:` and `steps:`. If main is protected, lift it up with a branch and a PR.', check: (c) => (Object.entries(headTree(repo(c))).some(([k, v]) => /^templates\/.+\.ya?ml$/.test(k) && /^parameters:/m.test(v) && /^steps:/m.test(v)) ? true : 'There is no template in main templates/*.yml with parameters: and steps:.') },
        { id: 'use', title: 'Create a pipeline whose YAML uses the template with - template:', check: (c) => ((proj(c)?.pipelines ?? []).some((p) => /-\s*template:\s*\/?templates\//.test(headTree(repo(c))[p.yamlPath] ?? '')) ? true : 'No pipeline uses a template/ with - template:.') },
        { id: 'param', title: 'Declares in that pipeline a parameter in runtime environment with dev and prod values', check: (c) => ((proj(c)?.pipelines ?? []).some((p) => pipelineParameters(headTree(repo(c))[p.yamlPath] ?? '').some((x) => x.name === 'entorno' && ['dev', 'prod'].every((v) => (x.values ?? []).map(String).includes(v)))) ? true : 'No pipeline declares the environment parameter with values: [dev, prod].') },
        { id: 'run', title: 'Run the pipeline by choosing environment = prod and check the full "YAML" tab', check: (c) => (recentRuns(c, proj(c)).some((r) => ok(r) && r.parameters?.entorno === 'prod' && Object.keys(r.templates ?? {}).some((t) => t.startsWith('templates/'))) ? true : 'There is no correct execution with entorno=prod that uses a template.') },
      ],
      solution: `\`\`\`bash
cd ~/lab-devops && git checkout main && git pull
git checkout -b feature/plantillas
mkdir -p templates
cat > templates/build.yml <<'EOF'
parameters:
- name: nodeVersion
  type: string
  default: '20.x'
- name: runTests
  type: boolean
  default: true

steps:
- task: NodeTool@0
  inputs:
    versionSpec: \${{ parameters.nodeVersion }}
- script: npm install
  displayName: 'npm install'
- \${{ if parameters.runTests }}:
  - script: npm test
    displayName: 'npm test'
EOF
cat > plantillas.yml <<'EOF'
trigger: none

parameters:
- name: entorno
  displayName: Entorno de destino
  type: string
  default: dev
  values:
  - dev
  - prod

pool:
  vmImage: ubuntu-latest

steps:
- template: templates/build.yml
  parameters:
    nodeVersion: '20.x'
- script: echo "Desplegando en \${{ parameters.entorno }}"
  displayName: 'Desplegar en \${{ parameters.entorno }}'
EOF
git add . && git commit -m "Plantilla de compilación" && git push -u origin feature/plantillas
PR=$(az repos pr create --source-branch feature/plantillas --target-branch main --title "Plantilla de compilación" --query pullRequestId -o tsv)
az repos pr set-vote --id $PR --vote approve
az repos pr update --id $PR --status completed
az pipelines create --name plantillas --repository lab-devops --branch main --yml-path /plantillas.yml --skip-first-run
az pipelines run --name plantillas --branch main --parameters entorno=prod
\`\`\`

If the branch directive requires a validation compilation, wait until it is finished before completing the PR. From the portal: **Pipelines → templates → Run** displays the dropdown *Destiny environment*; and **Edit** opens the editor, where **Validar** checks the YAML and the templates without running anything.`,
      wrapUp: 'Now any pipeline can reuse templates/build.yml with a line. Try passing it a parameter that does not exist (cour: network): Validation fails with Unexpected parameter, as in Azure DevOps.',
    },
  ],
  quiz: [
    { q: 'Why do you have to publish an artifact between the Build and Deploy phases?', options: ['To encrypt it', 'Because every job runs on a new agent and files don\'t persist', 'To make it smaller', 'No need.'], answer: 1, explain: 'Hosted agents are ephemeral: the artifact carries the result of the compilation.' },
    { q: 'What is an Azure Resource Manager service connection?', options: ['A user of Azure DevOps', 'The identity (service principal with a role and scope) with which the pipeline acts in Azure', 'A VPN', 'A type of agent'], answer: 1, explain: 'The pipeline uses that identity: its RBAC roles determine what it can deploy.' },
    { q: 'How do you get nothing to come into production without human revision?', options: ['With trigger: none', 'With approval in the prod environment', 'With a secret variable', 'With pool: self-hosted'], answer: 1, explain: 'Environmental approval checks stop the phase until someone approves.' },
    { q: 'A secret pipeline variable...', options: ['Always exposed as environment variable', 'It is masked in the records and needs to be mapped with env: to use it in scripts', 'Can be read in the YAML', 'Cannot be used on tasks'], answer: 1, explain: 'Secrets are not automatically exposed to the script environment and are hidden with ***.' },
    { q: 'What does `trigger: none` mean?', options: ['Runs in every push', 'Only run manually (or by another mechanism), not by CI', 'You can never run', 'Runs every night'], answer: 1, explain: 'Turn off the CI trigger.' },
    { q: 'When is `${{ parameters.entorno }}` evaluated?', options: ['executing each step', 'When compiling the YAML, before the execution begins', 'Only in conditions', 'Never: it\'s a comment'], answer: 1, explain: 'The expressions ${{ }} are build time: so you can add or remove steps with if/each. $(variable) is resolved when running.' },
  ],
};

export const _l10 = { T };
