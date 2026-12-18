import { useState, useSyncExternalStore } from 'react';
import { flushSave, getState } from '../../engine/store';
import { isRemote, readKey, recoveredData, retrySave, saveStatus, subscribeSave, mirrorEnabled } from '../../engine/persistence';
import { setUi } from '../uiStore';

const messages = {
  server: 'Saved on the local server.',
  mirrored: 'Saved to Docker and copied to the local folder.',
  saving: 'Saving changes…',
  conflict: 'Another tab has saved a newer version. Export this tab before reloading. Its changes have not been applied to the saved lab.',
  offline: 'Save pending. Keep this tab open. Check Docker Desktop and available disk space. The lab will retry.',
  browser: 'Browser storage only. Open the lab through the Windows launcher to save to Docker.',
  full: 'Browser storage failed. Export the lab before closing this tab.',
  mirror: 'The Windows copy is behind. Check folder access and disk space, then retry.',
  recovered: 'A different browser copy was kept separately. Download it below to check for missing resources.',
};
export function SaveWarning() {
  const status = useSyncExternalStore(subscribeSave, saveStatus, saveStatus);
  if (!['offline','full','conflict','mirror','recovered'].includes(status)) return null;
  return <div role="alert" style={{background:'#fff4ce',color:'#402f00',padding:'6px 14px',fontSize:13}}>
    {messages[status]}{' '}
    <button className="btn small" onClick={() => setUi({settingsOpen: true})}>Storage settings</button>
  </div>;
}
type Point = { file:string; url:string; time:number; bytes:number };
function RecoveryPoints() {
  const [points,setPoints]=useState<Point[]>();
  const [error,setError]=useState(false);
  return <div>
    <button className="btn small" onClick={async()=>{
      try {
        const res=await fetch('/api/backups',{cache:'no-store'});
        if (!res.ok) throw Error();
        const data=await res.json();
        if (!Array.isArray(data)) throw Error();
        setPoints(data);
        setError(false);
      } catch {setPoints(undefined);setError(true);}
    }}>Recovery points</button>
    {error && <p role="alert">Could not load recovery points. Check the local server and try again.</p>}
    {points && <p className="small">The server keeps up to three earlier saves per file. Export your current lab first. Download a copy below and use Import to review and confirm replacement.</p>}
    {points?.length===0 && <p>No earlier saves yet.</p>}
    {points?.map(p=><div key={p.url}><a download href={p.url}>{p.file==='nube.json'?'Cloud':'Academy'} · {new Date(p.time).toLocaleString('en-US')} · {Math.ceil(p.bytes/1024)} KiB</a></div>)}
  </div>;
}
export function StorageStatus() {
  const status = useSyncExternalStore(subscribeSave, saveStatus, saveStatus);
  const s = getState();
  const recovery = recoveredData();
  function download(i: number) {
    const raw = recovery[i];
    if (!raw) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([raw], {type:'application/json'}));
    a.download = i ? 'recovered-academy.json' : 'recovered-cloud.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return <div style={{marginBottom:12}}>
    <div role="status" data-save={status}>{messages[status]}</div>
    <p className="muted small">{s.resourceGroups.length} resource groups · {s.resources.length} resources including dependencies · {Math.ceil(new Blob([readKey('azlab:cloud:v1') ?? '']).size / 1024)} KiB of simulated cloud data</p>
    {mirrorEnabled() && <p className="small">With the Windows launcher, open <code style={{overflowWrap:'anywhere'}}>%USERPROFILE%\AzureLabData\current</code>. Check <b>inventory.json</b> for resource names. Keep <b>nube.json</b> and <b>academia.json</b> private.</p>}
    {status !== 'conflict' && <button className="btn small" onClick={() => {flushSave(); void retrySave();}}>Save now</button>}
    {isRemote() && <RecoveryPoints/>}
    {recovery.map((item,i) => item && <button className="btn small" key={i} onClick={() => download(i)}>Download recovered {i ? 'progress' : 'cloud'}</button>)}
  </div>;
}
