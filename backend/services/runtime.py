"""Opt-in, loopback-only Docker execution of two explicitly allowlisted images."""
import os,shutil,subprocess,json,re
from .network import fail
IMAGES={"web":("nginxinc/nginx-unprivileged:stable-alpine",[8080]),"storage":("mcr.microsoft.com/azure-storage/azurite:latest",[10000,10001,10002])}
LABEL="io.azurelab.resource"
def enabled():return os.getenv("AZURELAB_ENABLE_DOCKER")=="1" and bool(os.getenv("AZURELAB_PASSWORD"))
def run(args,allow_error=False):
    if not shutil.which("docker"):fail("Docker CLI not found. Install Docker Desktop or use simulation.",503)
    # Do not inherit overrides that could point at a remote daemon.
    if os.getenv("DOCKER_HOST") or os.getenv("DOCKER_CONTEXT"):fail("Remove DOCKER_HOST / DOCKER_CONTEXT overrides. Only local Docker contexts are supported.",409)
    try:
        p=subprocess.run(["docker",*args],capture_output=True,text=True,timeout=20,check=False)
    except (OSError,subprocess.TimeoutExpired):fail("Docker command unavailable or timed out.",503)
    if p.returncode and not allow_error:fail("Docker operation failed: "+(p.stderr or p.stdout).strip()[:400],409)
    return p
def preflight():
    if not enabled():fail("Local execution is off. Set AZURELAB_ENABLE_DOCKER=1 and AZURELAB_PASSWORD before starting the portal.",403)
    ctx=run(["context","inspect","--format","{{json .Endpoints.docker.Host}}"]).stdout.strip()
    try:host=json.loads(ctx)
    except ValueError:fail("Could not verify Docker context.",409)
    # Only known local Unix socket or Windows named pipe.
    if not isinstance(host,str) or not (host.startswith("unix:///") or host.startswith("npipe:////./pipe/")):fail("Remote Docker endpoints are not allowed.",409)
    run(["info","--format","{{.ServerVersion}}"])
def cname(rid):
    if not re.fullmatch(r"[a-f0-9-]{36}",rid):fail("Invalid resource ID.")
    return "azurelab-"+rid
def inspect(rid):
    p=run(["container","inspect",cname(rid)],allow_error=True)
    if p.returncode:
        if "No such" in (p.stderr+p.stdout):return None
        fail("Could not inspect local container.",409)
    try:r=json.loads(p.stdout)[0]
    except (ValueError,IndexError):fail("Invalid Docker response.",503)
    if (r.get("Config",{}).get("Labels") or {}).get(LABEL)!=rid:fail("Container exists but is not owned by this resource.",409)
    ports=r.get("NetworkSettings",{}).get("Ports",{}) or {}
    return {"name":r.get("Name","").lstrip("/"),"state":r.get("State",{}).get("Status"),"image":r.get("Config",{}).get("Image"),"ports":ports}
def action(r,what,confirm=False):
    preflight()
    rid=r["id"];current=inspect(rid)
    if what=="local_status":return current or {"state":"Not provisioned"}
    if not confirm:fail("Confirm that you want to change local Docker infrastructure.")
    if what=="local_stop":
        if not current:return {"state":"Not provisioned"}
        run(["container","rm","-f",cname(rid)])
        return {"state":"Removed","note":"Container and its temporary data were removed."}
    if current:fail("Local container already exists. Inspect or remove it first.",409)
    image,ports=IMAGES["storage" if r["kind"]=="Storage Account" else "web"]
    run(["image","inspect",image]) # do not automatically pull
    args=["run","-d","--pull=never","--name",cname(rid),"--label",LABEL+"="+rid,"--memory","384m","--cpus","0.75","--pids-limit","128","--cap-drop","ALL","--security-opt","no-new-privileges","--read-only","--tmpfs","/tmp:rw,nosuid,nodev,size=64m"]
    for port in ports:args+=["-p",f"127.0.0.1::{port}"]
    if r["kind"]=="Storage Account":args+=["--tmpfs","/data:rw,nosuid,nodev,size=128m",image,"azurite","--location","/data","--blobHost","0.0.0.0","--queueHost","0.0.0.0","--tableHost","0.0.0.0"]
    else:args+=[image]
    run(args)
    return inspect(rid) or {"state":"Provisioned; inspect again"}
