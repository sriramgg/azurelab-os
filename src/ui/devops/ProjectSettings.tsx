import { useSyncExternalStore, useState, type ReactNode } from 'react';
import type { DevOpsProject, DevOpsEnvironment, DevOpsRepo } from '../../engine/types';
import { changed, checkpoint, getState } from '../../engine/store';
import { deploymentBlock, parseBranches } from '../../engine/services/devopsChecks';
import { branchProtected } from '../../engine/services/devops';
import { useRoute } from '../hooks';
import { setUi } from '../uiStore';
import { saveStatus, subscribeSave } from '../../engine/persistence';
import { Icon } from '../components/Icons';
import { Checkbox } from '../components/common';
import './workspace.css';

type Props = { p: DevOpsProject };
export const projectUrl = (p: DevOpsProject) => '#/devops/' + encodeURIComponent(p.name);
const menu = [
  ['General', 'general', 'Overview', 'overview'],
  ['Repos', 'repositories', 'Repositories', 'git'],
  ['Pipelines', 'pipelines', 'Settings', 'settings2'],
  ['', 'connections', 'Service connections', 'link'],
  ['', 'permissions', 'Pipeline permissions', 'lock'],
  ['', 'checks', 'Approvals and checks', 'env'],
];

export function SettingsNav({ p }: Props) {
  const page = useRoute().parts[3] || 'connections';
  const root = projectUrl(p);
  return <nav className="ado-nav az-settings-nav" aria-label="Project settings">
    <a href={root}><Icon name="back"/> Back to project</a>
    <h2>Project settings</h2>
    {menu.map(([group, key, label, icon]) => <div key={key}>
      {group && <h3>{group}</h3>}
      <a href={root + '/settings/' + key} aria-current={page === key ? 'page' : undefined} className={page === key ? 'active' : ''}>
        <Icon name={icon}/> {label}
      </a>
    </div>)}
    <div className="sidenav-sep"/>
    <a href={root + '/learn'}><Icon name="book"/> Learning lab</a>
  </nav>;
}

export function SaveIndicator() {
  const status = useSyncExternalStore(subscribeSave, saveStatus, saveStatus);
  const labels = {
    server: 'Saved locally', mirrored: 'Saved + copied', saving: 'Saving…',
    browser: 'Browser only', full: 'Storage full', offline: 'Save pending',
    mirror: 'Copy pending', conflict: 'Save conflict', recovered: 'Recovery available',
  };
  return <button className="az-save" data-save={status} onClick={() => setUi({settingsOpen:true})} title="Storage settings and manual save">
    <Icon name={status==='server' || status==='mirrored' ? 'check' : 'info'}/>{labels[status]}
  </button>;
}

export function saveSettings() {
  changed();
  checkpoint();
}

function Switch({ title, help, on, update }: { title: string; help: string; on?: boolean; update: (value: boolean) => void }) {
  return <div className="az-option">
    <div><b>{title}</b><p>{help}</p></div>
    <button type="button" role="switch" aria-label={title} aria-checked={!!on} onClick={() => update(!on)}><span/></button>
  </div>;
}

function General({p}: Props) {
  const [description, setDescription] = useState(p.description);
  return <>
    <h1>Overview</h1>
    <section className="az-panel">
      <h2>Project details</h2>
      <dl className="az-details">
        <dt>Project</dt><dd>{p.name}</dd>
        <dt>Visibility</dt><dd>Private · Local simulation</dd>
        <dt>Process</dt><dd>Agile</dd>
        <dt>Version control</dt><dd>Git</dd>
      </dl>
      <label><b>Description</b>
        <textarea className="textarea" rows={3} maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/>
      </label>
      <button className="btn primary" disabled={description === p.description} onClick={()=>{ p.description = description; saveSettings(); }}>Save</button>
    </section>
    <section className="az-panel"><h2>Project configuration</h2>
      {[
        ['repositories','Repositories',p.repos.filter(r => branchProtected(r, r.defaultBranch)).length + ' of ' + p.repos.length + ' default branches protected'],
        ['checks','Approvals and checks',p.environments.filter(e=>e.requireApproval).length + ' of ' + p.environments.length + ' environments require approval'],
        ['connections','Service connections',p.serviceConnections.length + ' configured'],
      ].map(([key,label,stat])=><a key={key} className="az-line" href={projectUrl(p)+'/settings/'+key}><strong>{label}</strong><span className="muted">{stat}</span><Icon name="chevron"/></a>)}
    </section>
  </>;
}

function Triggers({p}: Props) {
  const [draft, setDraft] = useState(p.pipelineSettings ?? {});
  return <>
    <h1>Pipeline settings</h1>
    <p>These rules apply to every YAML pipeline in {p.name}. Existing runs keep their inputs.</p>
    <section className="az-panel">
      <h2>Triggers and run inputs</h2>
      <Switch title="Disable implied YAML CI trigger" help="When enabled, a push starts a run only if the YAML includes a matching trigger. Manual runs and pull request validation still work." on={draft.explicitCI} update={explicitCI=>setDraft({...draft, explicitCI})}/>
      <Switch title="Allow only parameters at queue time" help="Block custom name=value overrides on manual runs. Use typed YAML parameters to offer a list of approved choices instead." on={draft.parametersOnly} update={parametersOnly=>setDraft({...draft,parametersOnly})}/>
      <button className="btn primary" onClick={()=>{p.pipelineSettings=draft; saveSettings();}}>Save</button>
    </section>
    <section className="az-panel"><h2>Push behavior preview</h2>
      <p>See what will happen when you push to main with the settings above.</p>
      {['No trigger declared','trigger: [main]','trigger: none'].map((label, i)=><div key={label} className="az-line">
        <code>{label}</code><b>{i===2 || (i===0 && draft.explicitCI) ? 'No CI run' : 'Starts CI'}</b>
      </div>)}
    </section>
  </>;
}

function EnvironmentChecks({env, p}: Props & {env: DevOpsEnvironment}) {
  const [approval,setApproval] = useState(env.requireApproval);
  const [freeze,setFreeze] = useState(!!env.deploymentFreeze);
  const [branch,setBranch] = useState(!!env.allowedBranches);
  const [refs,setRefs] = useState(env.allowedBranches?.join(', ') ?? 'refs/heads/main');
  const [protectedOnly,setProtected] = useState(!!env.requireProtection);
  const [error,setError] = useState('');
  function apply() {
    try {
      const allowed = branch ? parseBranches(refs) : undefined;
      env.allowedBranches = allowed;
      env.requireProtection = branch && protectedOnly;
      env.requireApproval = approval;
      env.deploymentFreeze = freeze;
      env.approvers = approval ? (env.approvers.length ? env.approvers : [getState().me.displayName]) : [];
      setError('');
      saveSettings();
    } catch (e) { setError((e as Error).message); }
  }
  return <>
    <section className="az-panel">
      <h2>Pre-deployment checks</h2>
      <Switch title="Deployment freeze" help="Block new deployments to this environment, including stages waiting for approval. Already running jobs are not interrupted." on={freeze} update={setFreeze}/>
      <Switch title="Branch control" help="Only the listed Git branches can deploy. The stage fails before approval if a branch is blocked." on={branch} update={v=>{setBranch(v);setError('');}}/>
      {branch && <div className="az-inset">
        <label><b>Allowed branches</b>
          <input className="input mono" value={refs} onChange={e=>{setRefs(e.target.value);setError('');}}/>
        </label>
        <p>Use full names separated by commas, for example refs/heads/main, refs/heads/release.</p>
        <Checkbox label="Require branch protection" checked={protectedOnly} onChange={setProtected}/>
        {protectedOnly && <p>Set at least one <a href={projectUrl(p)+'/settings/repositories'}>branch policy</a> on the default branch. Other branches are unprotected in this lab.</p>}
      </div>}
      <Switch title="Require approval" help="Pause the stage until you approve or reject the deployment on the run page. You play the reviewer in this single-user lab." on={approval} update={setApproval}/>
      {approval && <p>Approver · {env.approvers.join(', ') || getState().me.displayName}</p>}
      {error && <p role="alert" className="az-error">{error}</p>}
      <button className="btn primary" onClick={apply}>Save checks</button>
    </section>
    <section className="az-panel"><h2>Saved checks preview</h2>
      <p>Save changes, then review the result for each pipeline's current branches.</p>
      {p.pipelines.flatMap(pl => Object.keys(p.repos.find(r=>r.id===pl.repoId)?.branches ?? {}).map(name => {
        const source = 'refs/heads/'+name;
        const reason = deploymentBlock(p,pl,source,env);
        return <div className="az-line" key={pl.id+'/'+name}><span><b>{pl.name}</b><br/><code>{source}</code></span><span>{reason ?? (env.requireApproval ? 'Approval required' : 'Allowed')}</span></div>;
      }))}
    </section>
    <div className="az-note"><Icon name="info"/> <span>Checks belong to the environment. Editing the pipeline YAML does not remove them. Review <a href={projectUrl(p)+'/settings/permissions?resource=env-'+env.id}>pipeline permissions</a> to limit access.</span></div>
  </>;
}

function Permissions({p}: Props) {
  const q = useRoute().query.get('resource');
  const list = [
    ...p.environments.map(r=>({key:'env-'+r.id,type:'Environment',r})),
    ...p.serviceConnections.map(r=>({key:'sc-'+r.id,type:'Service connection',r})),
    ...p.variableGroups.map(r=>({key:'vg-'+r.id,type:'Variable group',r})),
  ];
  const [key,setKey] = useState(q ?? '');
  const selected = list.find(x=>x.key===key) ?? list[0];
  return <>
    <h1>Pipeline permissions</h1>
    <p>Decide which pipelines can use each resource. These permissions are separate from the Azure roles assigned to a service connection.</p>
    {selected ? <>
      <label className="az-picker">Resource
        <select className="select" value={selected.key} onChange={e=>setKey(e.target.value)}>
          {list.map(({key,type,r})=><option key={key} value={key}>{type} · {r.name}</option>)}
        </select>
      </label>
      <Access key={selected.key} p={p} resource={selected.r}/>
    </> : <NoResources p={p}/>}
  </>;
}

function Access({p,resource}: Props & {resource: {name:string;pipelineIds?:string[]}}) {
  const [open,setOpen] = useState(resource.pipelineIds===undefined);
  const [ids,setIds] = useState(resource.pipelineIds ?? []);
  return <section className="az-panel">
    <h2>{resource.name}</h2>
    <Switch title="Open access" help="Allow every current and future pipeline in this project to use this resource. Turn off to select individual pipelines." on={open} update={setOpen}/>
    {!open && <>
      <h3>Authorized pipelines</h3>
      {p.pipelines.map(pl=><div className="az-line" key={pl.id}>
        <Checkbox checked={ids.includes(pl.id)} label={pl.name} onChange={v=>setIds(v ? [...ids,pl.id] : ids.filter(id=>id!==pl.id))}/>
        <code>{pl.yamlPath}</code>
      </div>)}
      {!ids.length && <p role="status">No pipeline will be authorized. {p.pipelines.length===0 && <a href={projectUrl(p)+'/pipelines'}>Create a pipeline</a>}</p>}
    </>}
    <button className="btn primary" onClick={()=>{resource.pipelineIds=open ? undefined : ids; saveSettings();}}>Save permissions</button>
  </section>;
}

function NoResources({p}:Props) {
  return <section className="az-panel"><h2>Create an environment first</h2>
    <p>Give your deployment a destination such as production, then add checks to control access.</p>
    <a className="btn primary" href={projectUrl(p)+'/environments'}>Open environments</a>
  </section>;
}

function Checks({p}: Props) {
  const [id,setId] = useState(useRoute().query.get('id'));
  const env = p.environments.find(e=>e.id===id) ?? p.environments[0];
  return <>
    <h1>Approvals and checks</h1>
    <p>Choose an environment. All its checks must pass before deployment jobs start.</p>
    {env ? <>
      <label className="az-picker">Environment
        <select className="select" value={env.id} onChange={e=>setId(e.target.value)}>
          {p.environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
      <EnvironmentChecks key={env.id} env={env} p={p}/>
    </> : <NoResources p={p}/>}
  </>;
}

export function ProjectSettings({p,policies,connections}: Props & {policies:(repo:DevOpsRepo)=>ReactNode;connections:ReactNode}) {
  const route = useRoute();
  const page = route.parts[3] || 'connections';
  const [id,setId] = useState('');
  const repo = p.repos.find(r=>r.id===id) ?? p.repos[0];
  if (page==='connections') return connections;
  return <div className="ado-body"><div className="az-screen">
    {page==='repositories' ? <>
      <h1>Repositories</h1><p>Choose a repository to manage policies for its default branch. Policy changes save immediately.</p>
      {repo ? <>
        <label className="az-picker">Repository
          <select className="select" value={repo.id} onChange={e=>setId(e.target.value)}>
            {p.repos.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {policies(repo)}
      </> : <a href={projectUrl(p)+'/repos'}>Create a repository</a>}
    </> : page==='pipelines' ? <Triggers p={p}/> : page==='permissions' ? <Permissions p={p}/> : page==='checks' ? <Checks p={p}/> : <General p={p}/>}
  </div></div>;
}
