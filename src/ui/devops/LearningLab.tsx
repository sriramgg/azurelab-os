import type { ReactNode } from 'react';
import type { DevOpsProject } from '../../engine/types';
import { checkpoint, getState } from '../../engine/store';
import { branchProtected, queueRun } from '../../engine/services/devops';
import { startReleaseLab } from '../../engine/services/devopsChecks';
import { Icon } from '../components/Icons';
import { navigate, useCloud } from '../hooks';
import { toast } from '../uiStore';
import { projectUrl } from './ProjectSettings';

function launch() {
  try {
    const project = startReleaseLab(getState().me.displayName);
    checkpoint();
    navigate(projectUrl(project) + '/learn');
  } catch (error) { toast('Could not start exercise', 'error', (error as Error).message); }
}

export function LabBanner() {
  const existing = useCloud().devops.projects.find(p=>p.releaseLab);
  return <div className="az-banner">
    <div className="az-emblem"><Icon name="rocket" size={25}/></div>
    <div><div className="az-kicker">Guided lab · Azure Pipelines</div>
      <h2>Protect a production release</h2>
      <p>Practise branch policies, access and approvals in a separate local project. No cloud account required.</p>
    </div>
    <div className="az-actions">
      {existing ? <a className="btn primary" href={projectUrl(existing)+'/learn'}>Continue lab</a> : <button className="btn primary" onClick={launch}>Start release lab</button>}
    </div>
  </div>;
}

export function LearningLab({p}: {p: DevOpsProject}) {
  useCloud();
  const pl = p.pipelines.find(x=>x.id===p.releaseLab?.pipelineId);
  const env = p.environments.find(e=>e.name==='production');
  const repo = p.repos.find(r=>r.id===pl?.repoId);
  const url = projectUrl(p);
  if (!pl || !env || !repo) return <div className="ado-body"><div className="az-screen">
    <h1>Learning lab</h1><LabBanner/>
    <h2>Explore your project</h2>
    <section className="az-panel">
      {[
        ['/repos','1. Prepare a repository','Initialize a Git repository, add a file and commit your first change.'],
        ['/pipelines','2. Create a pipeline','Choose Azure Repos Git, pick your repository and run a starter YAML file.'],
        ['/environments','3. Add an environment','Create production and use its exact name in a deployment job.'],
        ['/settings/checks','4. Review a deployment','Turn on approval, save the check and open your next run to approve or reject it.'],
      ].map(([path,title,help])=><a className="az-line" key={path} href={url+path}><div><b>{title}</b><p>{help}</p></div><Icon name="chevron"/></a>)}
    </section>
  </div></div>;
  const runs = p.runs.filter(r=>r.pipelineId===pl.id);
  const denied = runs.find(r=>r.sourceBranch==='refs/heads/feature/banner' && r.status==='failed' && r.error?.startsWith('Branch control:') && r.stages[0]?.status==='succeeded');
  const released = runs.find(r=>r.status==='succeeded' && r.sourceBranch==='refs/heads/main' &&
    r.stages.some(s=>s.approval?.status==='approved' && s.approval.environment===env.name) &&
    env.deployments.some(d=>d.runId===r.id && d.status==='succeeded'));
  const protectedMain = branchProtected(repo,'main');
  const restricted = env.pipelineIds?.length===1 && env.pipelineIds[0]===pl.id;
  const gated = env.allowedBranches?.length===1 && env.allowedBranches[0]==='refs/heads/main' && !!env.requireProtection && env.requireApproval;
  const ready = protectedMain && restricted && gated;
  const active = runs.find(r=>['queued','running','waiting'].includes(r.status));
  function start(branch:string) {
    try {
      const r = queueRun(p, pl!, branch, 'manual', getState().me.displayName);
      navigate(url+'/pipelines/runs/'+r.id);
    } catch(error) { toast('Run failed to start', 'error', (error as Error).message); }
  }
  const steps: [boolean,string,ReactNode,ReactNode][] = [
    [protectedMain, 'Protect main', <>Enable <b>Check for linked work items</b>. This requires a pull request tied to a task or story before code reaches main. The policy saves immediately.</>,
      <a href={url+'/settings/repositories'}>Branch policies</a>],
    [restricted, 'Limit production access', <>Select <b>Environment · production</b>. Turn off <b>Open access</b>, select <b>Website delivery</b> and save permissions. Other pipelines can no longer deploy here.</>,
      <a href={url+'/settings/permissions?resource=env-'+env.id}>Pipeline permissions</a>],
    [gated, 'Set deployment checks', <>Turn on <b>Branch control</b>. Keep <code>refs/heads/main</code>, select <b>Require branch protection</b> and turn on <b>Require approval</b>. Save checks.</>,
      <a href={url+'/settings/checks?id='+env.id}>Approvals and checks</a>],
    [!!denied, 'Test a blocked release', <>Run <code>feature/banner</code>. Build should succeed and Deploy should fail before asking for approval. Read the branch control message, then return to Learning lab.</>,
      <button className="btn" disabled={!ready || !!active} onClick={()=>start('feature/banner')}>Run feature branch</button>],
    [!!released, 'Approve the main release', <>Run <code>main</code>. Select <b>Approve</b> when Deploy pauses. Check the website artifact and deployment history. Try rejecting and retrying a stage to see which work is reused.</>,
      <button className="btn primary" disabled={!ready || !denied || !!active} onClick={()=>start('main')}>Run main</button>],
  ];
  const done = steps.filter(([ok])=>ok).length;
  return <div className="ado-body"><div className="az-screen az-course">
    <div className="az-kicker">Learning lab / Azure Pipelines</div>
    <h1>Protect a production release</h1>
    <p>Ship a storefront update. The pipeline packages a website, then verifies the artifact in a simulated production deployment. Nothing is published online.</p>
    <div className="az-course-grid">
      <section className="az-panel">
        <div className="az-progress"><b>{done===steps.length?'Lab complete':'Lab progress'}</b><span>{done} of {steps.length} complete</span></div>
        <progress value={done} max={steps.length} aria-label="Lab progress"/>
        {steps.map(([ok,title,details,action],i)=><div key={title} className={'az-step'+(ok?' done':'')}>
          <span className="az-number">{ok?<Icon name="check"/>:i+1}</span>
          <div><h3>{title}</h3><p>{details}</p>{action}</div>
        </div>)}
      </section>
      <aside>
        <section className="az-panel">
          <h2>Release path</h2>
          <div className="az-chain">
            {[
              ['git','Azure Repos','/repos'],
              ['library','web-config','/library'],
              ['pipeline','Website delivery','/pipelines/edit/'+pl.id],
              ['env','production','/environments'],
            ].map(([icon,label,path])=><a href={url+path} key={label}><Icon name={icon}/>{label}</a>)}
          </div>
        </section>
        <section className="az-panel">
          <h2>Recent runs</h2>
          {!runs.length && <p>Finish the first three settings to unlock the practice runs.</p>}
          {[...new Set([active,...runs.slice(0,4)])].map(r=>r && <a className="az-run" href={url+'/pipelines/runs/'+r.id} key={r.id}>
            <b>#{r.buildNumber} · {r.sourceBranch.slice(11)}</b>
            <span>{r.status==='waiting'?'Review approval':r.error?.startsWith('Branch control:')?'Blocked by branch control':r.status}</span>
          </a>)}
        </section>
        <a href="#/academy">Back to Academy</a>
      </aside>
    </div>
  </div></div>;
}
