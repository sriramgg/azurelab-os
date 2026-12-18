"""Start and restart the packaged Node server on loopback using a temporary data directory."""
import tempfile, subprocess, os, sys, time, socket, json, urllib.request
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import windows as launcher

with tempfile.TemporaryDirectory(prefix='lab-restart-') as work:
    data = Path(work)/'source'
    host = Path(work)/'mirror'
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port=s.getsockname()[1]
    launcher.URL='http://127.0.0.1:'+str(port)
    launcher.COPY=host
    env={**os.environ,'PORT':str(port),'HOST':'127.0.0.1','DATA_DIR':str(data),'MIRROR_DIR':str(host)}
    for step in range(2):
        proc=subprocess.Popen(['node','server/server.mjs'],env=env,cwd=launcher.PROJECT)
        try:
            for _ in range(70):
                try:
                    saved=launcher.state()
                    break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError('No response from Node')
            key='azlab:cloud:v1'
            if not step:
                assert not saved['keys']
                demo={'schema':1,'me':{'upn':'demo@example.org'},'settings':{'onboarded':True},
                  'fs':{'t':'d','c':{}},'devops':{'projects':[]},'subscriptions':[{'id':'demo'}],
                  'resourceGroups':[{'id':'demo-rg','name':'demo-rg'}],
                  'resources':[{'id':'demo-vm','type':'Microsoft.Compute/virtualMachines','name':'demo-vm','resourceGroup':'demo-rg'}]}
                raw=json.dumps(demo).encode()
                req=urllib.request.Request(launcher.URL+'/api/state/azlab%3Acloud%3Av1',method='PUT',
                    data=raw,headers={'X-Azlab-Base':'new','Content-Type':'application/json'})
                with launcher.OPENER.open(req,timeout=5) as r: assert r.status==200
                saved=launcher.state()
            assert saved['keys'][key].encode()==raw
            assert (data/'nube.json').read_bytes()==raw
            launcher.check(saved,require_copy=True)
        finally:
            proc.terminate()
            proc.wait(timeout=10)
    print('Server process restart and Windows copy verification passed')

