"""Learning operations: persistent data, health/routing, identity, delivery and DR."""
import json,hashlib,re
from datetime import datetime, timezone,timedelta
from .network import fail,checked_int,addr
from .catalog import CAT
from ..store import uid,now,event

def init_platform(c):
    c.execute("CREATE TABLE IF NOT EXISTS objects (resource_id TEXT NOT NULL, family TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(resource_id,family,key))")
    c.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL)")
def put(c,rid,family,key,value):
    c.execute("INSERT INTO objects VALUES (?,?,?,?,?) ON CONFLICT(resource_id,family,key) DO UPDATE SET value=excluded.value,created_at=excluded.created_at",(rid,family,key,json.dumps(value),now()))
def entries(c,rid,family):
    return [{"key":x["key"],"value":json.loads(x["value"]),"updated_at":x["created_at"]} for x in c.execute("SELECT * FROM objects WHERE resource_id=? AND family=? ORDER BY created_at DESC",(rid,family))]
def remove(c,rid,family,key):
    if c.execute("DELETE FROM objects WHERE resource_id=? AND family=? AND key=?",(rid,family,key)).rowcount==0:fail("Entry not found.",404)
def read_setting(c,key,default):
    r=c.execute("SELECT value FROM settings WHERE key=?",(key,)).fetchone()
    return json.loads(r["value"]) if r else default
def set_setting(c,key,v):
    c.execute("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(key,json.dumps(v)))
def text(d,k,default="",maxlen=500,required=False):
    v=d.get(k,default)
    if not isinstance(v,str) or len(v)>maxlen or (required and not v.strip()):fail("Invalid "+k+".")
    return v.strip()
def enum(d,k,values,default=None):
    v=d.get(k,default or values[0])
    if v not in values:fail("Invalid "+k+".")
    return v
def result(message,**kw):return dict(message=message,**kw)
def change(c,r,changes):
    cfg=dict(r["config"],**changes)
    c.execute("UPDATE resources SET config=? WHERE id=?",(json.dumps(cfg),r["id"]))
def objkey(d):return text(d,"key",required=True,maxlen=200)
def healthy(r):return r["config"].get("health","Healthy")=="Healthy" and r["config"].get("status","Running")!="Stopped"
def metric(r,name):
    # Stable synthetic measurement for a resource; not real host telemetry.
    n=int(hashlib.sha256((r["id"]+name).encode()).hexdigest()[:6],16)
    if not healthy(r):return 0
    return n%101 if "percentage" in name else n%1000 if name=="Request count" else n%20
def waf_decision(waf,category):
    c=waf["config"];blocked=c.get("managed_rules",True) and c.get({"SQL injection":"block_sqli","XSS":"block_xss","Suspicious bot":"block_bot"}.get(category,"_none"),False)
    return (not blocked or c.get("mode")=="Detection"),("Detected" if blocked and c.get("mode")=="Detection" else "Blocked" if blocked else "Allowed")
def route_test(r,rows,d):
    from .advanced_engine import advanced_trace
    return advanced_trace(r,rows,d)
def access_test(user,rows,d):
    ix={x["id"]:x for x in rows};target=ix.get(text(d,"target",required=True))
    if not target:fail("Select a target resource.")
    operation=enum(d,"operation",["Read","Write","Delete","Assign role","Blob data"])
    principal={user["id"]}|{x["id"] for x in rows if x["kind"]=="Entra Group" and user["id"] in x["config"].get("members",[])}
    roles={"Reader":{"Read"},"Contributor":{"Read","Write","Delete"},"Owner":{"Read","Write","Delete","Assign role"},"Network Contributor":{"Read","Write","Delete"},"Storage Blob Data Contributor":{"Read","Blob data"}}
    allowed=[]
    for x in rows:
        if x["kind"]!="Role Assignment":continue
        c=x["config"]
        if c["principal"] not in principal:continue
        scope=c["scope"];scope_id=ix.get(c.get("scope_id"))
        match=scope=="Subscription" or (scope=="Resource" and c.get("scope_id")==target["id"]) or (scope=="Resource Group" and scope_id and scope_id["name"]==target["resource_group"])
        if not match or operation not in roles[c["role"]]:continue
        if c["role"]=="Network Contributor" and CAT[target["kind"]]["group"]!="Networking":continue
        if c["role"]=="Storage Blob Data Contributor" and target["kind"]!="Storage Account":continue
        allowed.append(x["name"])
    ok=user["config"].get("enabled",True) and bool(allowed)
    return result("Modeled access "+("granted" if ok else "denied"),allowed=ok,matching_assignments=allowed,operation=operation,note="Learning-only RBAC subset; not portal authentication or actual Entra permissions.")
def policy_check(r,rows):
    c=r["config"];scope=next((x for x in rows if x["id"]==c.get("scope")),None);items=[]
    for x in rows:
        if x["id"]==r["id"] or (scope and x["resource_group"]!=scope["name"]):continue
        cfg=x["config"];rule=c["rule"]
        if rule=="Require tag":ok=c["value"] in cfg.get("tags",{})
        elif rule=="Allowed region":ok=x["region"]==c["value"]
        elif rule=="Deny public storage":ok=x["kind"]!="Storage Account" or not cfg.get("public_access",False)
        else:ok=x["kind"] not in ("App Service","Function App","Storage Account") or cfg.get("https_only",True)
        items.append({"resource":x["name"],"kind":x["kind"],"compliant":ok})
    return result("Policy assessment complete",compliant=sum(x["compliant"] for x in items),total=len(items),items=items,effect=c["effect"],note="Assessment only; does not enforce Azure Policy.")
def pipeline(c,r,what,d,rows):
    cfg=r["config"];rid=r["id"];target=next((x for x in rows if x["id"]==cfg["target"]),None)
    if what=="pipeline_yaml":
        # Illustrative YAML for Azure DevOps. No secrets or live deployment task.
        return result("Illustrative Azure Pipelines YAML (safe echo steps)",code="trigger:\n- main\n\nstages:\n- stage: Build\n  jobs:\n  - job: BuildCode\n    steps:\n    - script: echo Build and test\n- stage: Scan\n  dependsOn: Build\n  jobs:\n  - job: ScanCode\n    steps:\n    - script: echo Run code scanner\n- stage: Deploy\n  dependsOn: Scan\n  jobs:\n  - deployment: DeployTraining\n    environment: "+cfg["environment"]+"\n    strategy:\n      runOnce:\n        deploy:\n          steps:\n          - script: echo Deploy training application\n",language="yaml",note="Configure real environment approvals/checks in Azure DevOps separately.")
    if what=="pipeline_history":return result("Pipeline runs",items=entries(c,rid,"runs"))
    if what=="pipeline_run":
        run_id=uid();build_bad=cfg.get("unit_tests",True) and cfg.get("test_outcome","Pass")=="Fail"
        branch_bad=cfg.get("branch_control",True) and cfg.get("branch_outcome","Allowed")=="Blocked"
        stages=[{"stage":"Build","status":"Failed" if build_bad else "Succeeded","detail":cfg["build"]+" build and test simulated"}]
        bad=cfg["code_scan"] and cfg["scan_scenario"]=="High severity finding" and (cfg.get("severity_gate","High")=="High" or cfg.get("finding_level","High")=="Critical")
        stages.append({"stage":"Code scan","status":"Skipped" if build_bad else "Failed" if bad else "Succeeded" if cfg["code_scan"] else "Skipped","detail":cfg["scan_scenario"] if cfg["code_scan"] else "Scan disabled"})
        state="Failed" if bad or build_bad or branch_bad else "Awaiting approval" if cfg["approval"] else "Succeeded" if target and healthy(target) and (not cfg.get("post_deploy_check",True) or cfg.get("deployment_outcome","Healthy")=="Healthy") else "Failed"
        stages.append({"stage":"Approval gate","status":"Waiting" if state=="Awaiting approval" else "Failed" if branch_bad else "Skipped","detail":"Branch control blocked" if branch_bad else "Manual review required" if cfg["approval"] else "No manual gate"})
        stages.append({"stage":"Deploy","status":"Waiting" if state=="Awaiting approval" else "Succeeded" if state=="Succeeded" else "Skipped","detail":"Modeled deployment only"})
        run={"id":run_id,"state":state,"stages":stages,"target":target["name"] if target else "Missing","target_id":cfg["target"],"environment":cfg["environment"],"post_deploy_check":cfg.get("post_deploy_check",True),"deployment_outcome":cfg.get("deployment_outcome","Healthy")}
        put(c,rid,"runs",run_id,run);return result("Pipeline "+state,run=run)
    key=text(d,"run_id",required=True);run=next((x["value"] for x in entries(c,rid,"runs") if x["key"]==key),None)
    if not run or run["state"]!="Awaiting approval":fail("Select a run awaiting approval.",409)
    original=next((x for x in rows if x["id"]==run["target_id"]),None)
    rejected=what=="pipeline_reject";ok=not rejected and original and healthy(original) and (not run.get("post_deploy_check",True) or run.get("deployment_outcome","Healthy")=="Healthy")
    run["state"]="Rejected" if rejected else "Succeeded" if ok else "Failed";run["stages"][2].update(status="Rejected" if rejected else "Approved",detail="Manual simulated decision");run["stages"][3].update(status="Skipped" if rejected else "Succeeded" if ok else "Failed")
    put(c,rid,"runs",key,run);return result("Pipeline "+run["state"],run=run)
def execute(c,r,what,d,rows):
    cfg=r["config"];rid=r["id"];kind=r["kind"];ix={x["id"]:x for x in rows}
    if what=="effective_network":
        from .network_review import inspect_network
        return inspect_network(r,rows)
    if what=="inspect":return result("Configuration stored and references validated on save",configuration=cfg,mode="simulated")
    if what=="vm_state":
        state=enum(d,"state",["Running","Stopped"]);change(c,r,{"status":state});return result("Simulated workload "+state.lower())
    if what=="metrics":return result("Synthetic training metrics",metrics={n:metric(r,n) for n in ["CPU percentage","Memory percentage","Request count","HTTP errors"]},note="Synthetic values; not real Azure or local host telemetry.")
    if what=="route_test":return route_test(r,rows,d)
    if what=="app_request":
        from .advanced_engine import request_inputs,web_access
        proto,port,path,host,src,scope,category,authenticated=request_inputs(d)
        ok,detail=web_access(r,proto,path,src,scope,authenticated,host) if healthy(r) else (False,"Modeled workload is unhealthy or stopped.")
        return result("Modeled app request "+("accepted" if ok else "blocked"),reachable=ok,steps=[{"resource":r["name"],"passed":ok,"detail":detail}],note="Training IP and authenticated flag only; no real JWT or HTTP request.")
    if what=="static_deploy":
        revision=text(d,"revision","v1",80,True)
        put(c,rid,"static_deployments",uid(),{"revision":revision,"branch":cfg.get("branch"),"output_location":cfg.get("output_location"),"status":"Simulated deployment"})
        return result("Modeled static artifact deployed",revision=revision)
    if what=="static_history":return result("Static deployment history",items=entries(c,rid,"static_deployments"))
    if what=="waf_test":
        ok,label=waf_decision(r,enum(d,"category",["Normal","SQL injection","XSS","Suspicious bot"]));return result(label,allowed=ok,mode=cfg["mode"])
    if what=="identity_test":return access_test(r,rows,d)
    if what=="policy_check":return policy_check(r,rows)
    if what=="alert_evaluate":
        target=ix[cfg["target"]];v=metric(target,cfg["metric"]);fire=cfg["enabled"] and (v>cfg["threshold"] if cfg["operator"]=="Greater than" else v<cfg["threshold"])
        out={"fired":fire,"value":v,"metric":cfg["metric"],"condition":cfg["operator"]+" "+str(cfg["threshold"]),"severity":cfg["severity"],"source":"Synthetic"}
        put(c,rid,"alerts",uid(),out);return result("Alert fired" if fire else "Alert not fired",**out)
    if what=="logs_query":
        needle=text(d,"query","",100).lower();items=[dict(x) for x in c.execute("SELECT * FROM activity ORDER BY created_at DESC LIMIT 200") if needle in x["message"].lower()];return result("Activity log matches",items=items)
    if what.startswith("pipeline_"):return pipeline(c,r,what,d,rows)
    if what=="function_invoke":
        payload=text(d,"payload","hello",4096)
        handler=cfg["handler"]
        if handler=="Echo":out=payload
        elif handler=="Character count":out=len(payload)
        else:
            try:
                vals=[int(x.strip()) for x in payload.split(",")];out=sum(vals)
            except ValueError:fail("Provide comma-separated integers.")
        if not healthy(r):fail("Function host is unhealthy.",409)
        put(c,rid,"invocations",uid(),{"trigger":cfg["trigger"],"handler":handler,"output":out});return result("Built-in handler executed locally",output=out,trigger=cfg["trigger"],note="No arbitrary uploaded code or Azure runtime executed.")
    if what.startswith("storage_"):
        family="storage:"+enum(d,"family",["Blob","Queue","Table"])
        if what=="storage_list":return result("Simulated "+family.split(":")[1]+" entries",items=entries(c,rid,family))
        key=objkey(d)
        if what=="storage_delete":remove(c,rid,family,key);return result("Entry deleted")
        val=text(d,"value","",8192);put(c,rid,family,key,val);return result("Training data saved in SQLite",key=key)
    if what.startswith("dns_"):
        if what=="dns_list":return result("DNS records",items=entries(c,rid,"dns"))
        key=objkey(d).lower()
        if not re.fullmatch(r"[a-z0-9_.@-]+",key):fail("Invalid DNS record label.")
        if what=="dns_delete":remove(c,rid,"dns",key);return result("Record removed")
        if what=="dns_resolve":
            val=next((x["value"] for x in entries(c,rid,"dns") if x["key"]==key),None)
            return result("Modeled DNS resolution" if val else "Record not found",record=val,zone=cfg["domain"])
        typ=enum(d,"record_type",["A","CNAME","TXT"]);val=text(d,"value",required=True)
        if typ=="A":addr(val)
        put(c,rid,"dns",key,{"type":typ,"value":val});return result("DNS record saved")
    if what.startswith(("image_","sql_","secret_","repo_")):
        family=what.split("_")[0]
        if what.endswith(("list","history")):return result("Training "+family+" inventory",items=entries(c,rid,family))
        key=objkey(d)
        if what.endswith("delete"):remove(c,rid,family,key);return result("Entry removed")
        val={"marker":"Dummy secret registered; no secret value retained"} if family=="secret" else {"value":text(d,"value","",maxlen=4096)}
        if family=="repo":val["commit_id"]=hashlib.sha256((key+now()).encode()).hexdigest()[:12]
        put(c,rid,family,key,val);return result("Training entry saved",key=key)
    if what.startswith("aks_"):
        if what=="aks_list":return result("Modeled Kubernetes deployments",items=entries(c,rid,"deployments"))
        key=objkey(d);old=next((x["value"] for x in entries(c,rid,"deployments") if x["key"]==key),None)
        if what=="aks_scale" and not old:fail("Deployment not found.",404)
        count=checked_int(d.get("replicas",1),0,100,"Replicas");image=old["image"] if old and what=="aks_scale" else text(d,"image","nginx:alpine",200,True)
        desired={"image":image,"desired":count,"ready":count if healthy(r) else 0,"namespace":"default"}
        put(c,rid,"deployments",key,desired);return result("Simulated deployment reconciled",deployment=desired)
    if what.startswith("backup_") or what=="dr_test":
        if what=="backup_list":return result("Modeled recovery points",items=entries(c,rid,"backups"))
        target=ix[cfg["target"]]
        if what=="backup_create":
            key=uid();put(c,rid,"backups",key,{"time":now(),"resource":target["name"],"region":target["region"],"configuration":target["config"]});return result("Configuration recovery point captured",recovery_point=key)
        points=entries(c,rid,"backups")
        if not points:fail("Create a recovery point first.",409)
        simulated_age=checked_int(d.get("age_minutes",0),0,10080,"Recovery point age");recovery=checked_int(d.get("recovery_minutes",30),1,10080,"Recovery duration")
        passed=simulated_age<=cfg["rpo"] and recovery<=cfg["rto"] and cfg["secondary_region"]!=target["region"]
        out={"rpo_target_minutes":cfg["rpo"],"actual_data_loss_minutes":simulated_age,"rto_target_minutes":cfg["rto"],"actual_recovery_minutes":recovery,"secondary_region":cfg["secondary_region"],"passed":passed}
        put(c,rid,"dr_runs",uid(),out);return result("DR exercise "+("met objectives" if passed else "missed objectives"),**out,note="Scenario inputs model an incident; no actual failover or restoration performed.")
    if what.startswith("terraform_"):
        targets=[ix[x] for x in cfg["targets"]];fingerprint=hashlib.sha256(json.dumps(targets,sort_keys=True).encode()).hexdigest()
        code='terraform {\n  required_version = ">= 1.4"\n}\n\n'+ '\n'.join('resource "terraform_data" "resource_'+str(i)+'" {\n  input = '+json.dumps(x["kind"]+":"+x["name"])+'\n}\n' for i,x in enumerate(targets))
        if what=="terraform_export":return result("Local-only Terraform example",code=code,language="hcl")
        if what=="terraform_plan":
            put(c,rid,"plans","latest",{"fingerprint":fingerprint,"targets":len(targets),"state":"Planned"});return result("Simulation plan generated",to_model=len(targets),fingerprint=fingerprint[:12],note="No Terraform CLI invoked.")
        prev=entries(c,rid,"plans")
        if not prev or prev[0]["value"]["fingerprint"]!=fingerprint:fail("Create a fresh plan after resource changes.",409)
        if cfg["approval"] and d.get("confirm") is not True:fail("Confirm the reviewed plan.")
        put(c,rid,"plans","latest",{"fingerprint":fingerprint,"targets":len(targets),"state":"Applied (simulated)"});return result("Plan marked applied in simulator",note="No provider or real infrastructure called.")
    if what.startswith("ansible_"):
        code="---\n- name: Local training playbook\n  hosts: localhost\n  connection: local\n  gather_facts: false\n  tasks:\n    - name: Preview training task\n      ansible.builtin.debug:\n        msg: "+json.dumps(cfg["task"]+": "+cfg["package"])+"\n"
        return result("Localhost-only Ansible example" if what=="ansible_export" else "Ansible dry-run preview",code=code,language="yaml",note="Safe debug task only; no shell or remote software changes.")
    fail("Action not implemented for this service.",404)
