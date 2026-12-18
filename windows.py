"""Azure Lab local launcher. Python 3.9+ standard library. No Azure connections."""
from pathlib import Path
from datetime import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import webbrowser

PROJECT = Path(__file__).resolve().parent
HOME = Path(os.environ.get("USERPROFILE", str(Path.home())))
ROOT = HOME / "AzureLabData"
COPY = ROOT / "current"
IMAGE = "azure-lab:local-save-v3.1.0"
NAME = "azure-lab"
VOLUME = "azlab-data"
URL = "http://localhost:8090"
COMPOSE = ["compose", "--project-name", NAME, "-f", str(PROJECT / "docker-compose.yml")]
FILES = {"azlab:cloud:v1": "nube.json", "azlab:academy:v1": "academia.json"}
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def docker(*args, stream=False, timeout=None, quiet=False):
    result = subprocess.run(["docker", *args], cwd=PROJECT, text=True, encoding="utf-8",
                            errors="replace", stdout=None if stream else subprocess.PIPE,
                            check=True, timeout=timeout, stderr=subprocess.PIPE if quiet else None)
    return (result.stdout or "").strip()

def state():
    with OPENER.open(URL + "/api/state", timeout=12) as r:
        body = json.load(r)
    if body.get("server") != NAME or not isinstance(body.get("keys"), dict):
        raise ValueError("The port does not belong to Azure Lab.")
    return body

def inspect_lab():
    if NAME not in docker("ps", "-a", "--format", "{{.Names}}").splitlines():
        return None
    info = json.loads(docker("inspect", "--type", "container", NAME))[0]
    mount = next((m for m in info["Mounts"] if m["Destination"] == "/data"), {})
    print("Container /data is backed by", mount.get("Name") or mount.get("Source") or "no volume")
    if mount.get("Name") != VOLUME or (info["Config"].get("Labels") or {}).get("com.docker.compose.project") != NAME:
        raise ValueError("Unexpected container or volume. No switch was made. Check Docker Desktop > Volumes.")
    return info

def check(body, require_copy=False):
    if body.get("mirror") == "pending":
        raise ValueError("The Windows copy needs attention. Check free space and folder permissions, then click Settings > Save now.")
    if require_copy and body.get("mirror") != "ready":
        raise ValueError("The updated lab is not running. Use INSTALL_AND_START.bat.")
    raw = body["keys"].get("azlab:cloud:v1")
    if raw is None:
        print("No cloud file yet. If you expected resources, export from the original browser before starting a new lab.")
    else:
        cloud = json.loads(raw)
        print("Resource groups:", len(cloud["resourceGroups"]), "  Resources including dependencies:", len(cloud["resources"]))
        print("VMs:", sum(r["type"].lower() == "microsoft.compute/virtualmachines" for r in cloud["resources"]))
        print("Cloud file size:", len(raw.encode("utf-8")), "bytes")
    if body.get("mirror") == "ready":
        for key, file in FILES.items():
            if key in body["keys"]:
                if not (COPY / file).is_file() or (COPY / file).read_bytes() != body["keys"][key].encode("utf-8"):
                    raise ValueError("The Windows file differs or a save is running. Retry CHECK_STORAGE.bat in a few seconds.")
        if raw:
            inv = json.loads((COPY / "inventory.json").read_text(encoding="utf-8"))
            if inv["revision"] != body["revs"]["azlab:cloud:v1"]:
                raise ValueError("Inventory is still updating. Run CHECK_STORAGE.bat again.")
        print("Windows folder:", COPY)
        if raw:
            print("Verified that server and Windows files agree.")
    else:
        print("This version uses only Docker volume azlab-data and the browser. The container file is /data/nube.json.")

def backup():
    # Mount only the named volume, read-only. Use the bundled Node image to avoid encoding conversions.
    out = ROOT / "backups" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    out.mkdir(parents=True)
    script = """const fs=require('node:fs');
    const crypto=require('node:crypto');
    const hashes={};
    for(const f of ['nube.json','academia.json','before-removal.json']){
      const path='/data/'+f;
      if(!fs.existsSync(path)) continue;
      const b=fs.readFileSync(path);
      fs.writeFileSync('/backup/'+f,b,{flag:'wx'});
      hashes[f]=crypto.createHash('sha256').update(b).digest('hex');
    }
    console.log(JSON.stringify(hashes));"""
    hashes = json.loads(docker("run","--rm","--network","none",
        "--mount","type=volume,source=azlab-data,target=/data,readonly",
        "--mount","type=bind,source="+out.as_posix()+",target=/backup",
        IMAGE,"node","-e",script))
    for name, digest in hashes.items():
        b = (out / name).read_bytes()
        if hashlib.sha256(b).hexdigest() != digest:
            raise ValueError("Backup verification failed. The original lab is unchanged.")
        obj = json.loads(b)
        if name == "nube.json" and (obj.get("schema") != 1 or not isinstance(obj.get("resources"),list)
            or not isinstance(obj.get("resourceGroups"),list) or not obj.get("me", {}).get("upn")):
            raise ValueError("The existing cloud looks damaged. Backup kept at " + str(out))
    for file in FILES.values():
        if (COPY / file).exists() and file not in hashes:
            raise ValueError("Windows has a copy missing from Docker. Both were protected. See docs/troubleshooting.md.")
    if hashes:
        print("Verified backup:", out)
    else:
        print("The existing Docker volume contains no saved JSON yet.")
    return hashes

def engine_ready():
    try:
        os_type = docker("info", "--format", "{{.OSType}}", timeout=8, quiet=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return False
    if os_type != "linux":
        raise ValueError("Switch to Linux containers in Docker Desktop and try again.")
    return True


def ensure_engine():
    if not shutil.which("docker"):
        raise ValueError("Docker CLI is missing. Open Docker Desktop and check the Windows PATH.")
    host = os.environ.get("DOCKER_HOST")
    if not host or os.environ.get("DOCKER_CONTEXT"):
        host = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}", timeout=10)
    if not host.startswith(("npipe://", "unix://")):
        raise ValueError("Choose a local Docker context. Remote Docker is not supported.")
    if engine_ready():
        return
    if not host.startswith("npipe://"):
        raise ValueError("Start your local Docker engine, then try again.")
    print("Starting Docker Desktop and waiting for the Linux engine...", flush=True)
    try:
        docker("desktop", "start", "--detach", timeout=15, quiet=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        print("Open Docker Desktop from the Start menu if it has not opened.", flush=True)
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if engine_ready():
            return
        time.sleep(3)
    raise ValueError("Docker Linux engine is unavailable. Check Docker Desktop, then run "
                     "docker desktop status, docker context ls and wsl --status in PowerShell.")


def main(action):
    ensure_engine()
    current = inspect_lab()
    if action == "check":
        if not current or not current["State"]["Running"]:
            raise ValueError("Start Azure Lab first. Your data volume was left alone.")
        check(state())
        return
    if action not in ("install","start"):
        raise ValueError("Use INSTALL_AND_START.bat, START_LAB.bat or CHECK_STORAGE.bat.")
    os.environ["AZLAB_COPY_DIR"] = COPY.as_posix()
    if VOLUME not in docker("volume","ls","--format","{{.Name}}").splitlines():
        raise ValueError("Existing azlab-data volume not found. Check the Docker Desktop context. No empty replacement was created.")
    COPY.mkdir(parents=True, exist_ok=True)
    if action == "install":
        print("Building the local image from the included portal. The current lab stays available during this step.",flush=True)
        docker(*COMPOSE,"build",stream=True)
        backup()
        docker(*COMPOSE,"up","-d","--no-build","--force-recreate",stream=True)
    elif current and current["Config"]["Image"] == IMAGE:
        if not current["State"]["Running"]:
            docker("start",NAME)
    else:
        raise ValueError("Run INSTALL_AND_START.bat once to activate the updated version.")
    for _ in range(40):
        try:
            body = state()
            break
        except (OSError,ValueError):
            time.sleep(1)
    else:
        raise ValueError("Server did not start. Check docker logs azure-lab. Your volume is still available.")
    for retry in range(3):
        try:
            check(body,require_copy=True)
            break
        except (OSError,ValueError):
            if retry==2: raise
            time.sleep(1)
            body=state()
    print("Opening",URL)
    webbrowser.open(URL)

if __name__ == "__main__":
    try:
        main(sys.argv[1] if len(sys.argv)>1 else "check")
    except Exception as exc:
        print("Azure Lab stopped this action.",exc)
        print("Keep the original project, browser data and azlab-data volume. See docs/troubleshooting.md.")
        sys.exit(1)
