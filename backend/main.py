from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field
from typing import Literal
from backend.store import ROOT,connect,init,all_rows,event,write,uid,now
from backend.services.network import validate,trace,fail
from backend.services.catalog import CAT,BASE,validate_fields,cross_validate,dependency,effective_lock
from backend.services.platform import init_platform,execute,read_setting,set_setting,put,entries,text
from backend.services import runtime
from backend import security
import json,re

init()
with connect() as c:init_platform(c)
app=FastAPI(title="AzureLab OS",version="1.1.0")
app.middleware("http")(security.guard)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=["127.0.0.1","localhost"])
app.mount("/assets",StaticFiles(directory=ROOT/"frontend"/"assets"),name="assets")
KINDS=tuple(CAT)
Name=Field(min_length=1,max_length=64,pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$")
class ResourceIn(BaseModel):
    name:str=Name
    kind:str=Field(min_length=1,max_length=64)
    resource_group:str=Field(default="learning-rg",min_length=1,max_length=64,pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$")
    region:str=Field(default="local",min_length=1,max_length=40,pattern=r"^[a-zA-Z0-9 -]+$")
    mode:Literal["simulated"]="simulated"
    cidr:str|None=None
    config:dict=Field(default_factory=dict)
class Flow(BaseModel):
    source:str
    destination:str
    protocol:Literal["TCP","UDP","ICMP"]="TCP"
    port:int=Field(default=443,ge=0,le=65535)

def record(input,rows,existing=None):
    r=input.model_dump()
    if r["kind"] not in CAT:fail("Unsupported resource type.")
    r["id"]=existing["id"] if existing else uid();r["created_at"]=existing["created_at"] if existing else now()
    if existing and (r["kind"]!=existing["kind"] or r["resource_group"]!=existing["resource_group"] or r["region"]!=existing["region"]):fail("Resource type, group and region cannot change.")
    if r["kind"]=="Resource Group":
        if existing and r["name"]!=existing["name"]:fail("Resource group rename is not supported.")
        r["resource_group"]=r["name"]
    elif not any(x["kind"]=="Resource Group" and x["name"]==r["resource_group"] for x in rows):fail("Create or select an existing resource group first.")
    for x in rows:
        if x["id"]==r["id"] or x["kind"]!=r["kind"] or x["name"].lower()!=r["name"].lower():continue
        if r["kind"]=="Resource Group" or (r["kind"]=="Subnet" and x["config"].get("vnet_id")==r["config"].get("vnet_id")) or (r["kind"]!="Subnet" and x["resource_group"]==r["resource_group"]):fail("This resource name already exists in its scope.",409)
    if existing and r["kind"]=="Subnet" and r["config"].get("vnet_id")!=existing["config"].get("vnet_id"):fail("Cannot move a subnet to another VNet.")
    original=r["config"].copy()
    if existing:original={**existing["config"],**original}
    if r["kind"] in BASE:r=validate(r,rows)
    else:r["cidr"]=None;r["config"]={}
    r["config"].update(validate_fields(r["kind"],original,rows))
    return cross_validate(r,rows)

def add(c,input):
    r=record(input,all_rows(c));write(c,r);event(c,"Created "+r["kind"]+": "+r["name"]);return r
@app.get("/")
def home():return FileResponse(ROOT/"frontend"/"index.html")
@app.get("/api/health")
def health():return {"status":"ok","version":"1.1.0","mode":"hybrid-capable"}
@app.get("/api/resources")
def resources():
    with connect() as c:return all_rows(c)
@app.get("/api/activity")
def activity():
    with connect() as c:return [dict(x) for x in c.execute("SELECT * FROM activity ORDER BY created_at DESC LIMIT 100")]
@app.post("/api/resources",status_code=201)
def create(r:ResourceIn):
    with connect() as c:
        c.execute("BEGIN IMMEDIATE")
        group=next((x for x in all_rows(c) if x["kind"]=="Resource Group" and x["name"]==r.resource_group),None)
        if r.kind!="Resource Group" and group and group["config"].get("lock")=="ReadOnly":fail("Resource group is read-only.",409)
        return add(c,r)
@app.put("/api/resources/{rid}")
def edit(rid:str,r:ResourceIn):
    with connect() as c:
        c.execute("BEGIN IMMEDIATE");rows=all_rows(c);old=next((x for x in rows if x["id"]==rid),None)
        if not old:fail("Resource not found.",404)
        if effective_lock(old,rows)=="ReadOnly":fail("Read-only lock blocks configuration changes. Remove the lock first.",409)
        if r.config.get("lock",old["config"].get("lock","None"))!=old["config"].get("lock","None"):fail("Use the resource lock action to change locks.")
        updated=record(r,rows,old)
        c.execute("UPDATE resources SET name=?,cidr=?,config=? WHERE id=?",(updated["name"],updated["cidr"],json.dumps(updated["config"]),rid))
        event(c,"Updated "+updated["kind"]+": "+updated["name"]);return updated
@app.delete("/api/resources/{rid}")
def delete(rid:str):
    with connect() as c:
        c.execute("BEGIN IMMEDIATE");rows=all_rows(c);r=next((x for x in rows if x["id"]==rid),None)
        if not r:fail("Resource not found.",404)
        if effective_lock(r,rows)!="None":fail("Resource lock blocks deletion.",409)
        if entries(c,rid,"local_runtime") and entries(c,rid,"local_runtime")[0]["value"].get("state") not in ("Removed","Not provisioned"):fail("Remove the local workload before deleting this configuration.",409)
        for x in rows:
            if x["id"]==rid:continue
            if (r["kind"]=="Resource Group" and x["resource_group"]==r["name"]) or dependency(x,rid):
                fail("Resource is referenced by "+x["name"]+". Remove the dependency first.",409)
        c.execute("DELETE FROM objects WHERE resource_id=?",(rid,));c.execute("DELETE FROM resources WHERE id=?",(rid,));event(c,"Deleted "+r["kind"]+": "+r["name"]);return {"deleted":True}
@app.post("/api/connectivity")
def connectivity(flow:Flow):
    with connect() as c:return trace(all_rows(c),flow.source,flow.destination,flow.protocol,flow.port)
@app.post("/api/labs/hub-spoke",status_code=201)
def lab():
    with connect() as c:
        c.execute("BEGIN IMMEDIATE")
        if any(x["kind"]=="Resource Group" and x["name"].lower()=="lab-hub-spoke" for x in all_rows(c)):fail("Lab already exists. Use its resources or remove them first.",409)
        group="lab-hub-spoke"
        def make(name,kind,cidr=None,**config):return add(c,ResourceIn(name=name,kind=kind,resource_group=group,cidr=cidr,config=config))
        make(group,"Resource Group")
        hub=make("vnet-hub","Virtual Network","10.10.0.0/16");a=make("vnet-app","Virtual Network","10.20.0.0/16");b=make("vnet-data","Virtual Network","10.30.0.0/16")
        allow=make("nsg-app","Network Security Group",rules=[dict(name="block-ssh",priority=100,direction="Inbound",action="Deny",protocol="TCP",source="Any",destination="Any",ports="22"),dict(name="allow-data-egress",priority=110,direction="Outbound",action="Allow",protocol="TCP",source="Any",destination="10.30.0.0/16",ports="443")])
        rt=make("rt-data","Route Table",routes=[])
        hs=make("snet-hub","Subnet","10.10.1.0/24",vnet_id=hub["id"])
        aps=make("snet-app","Subnet","10.20.1.0/24",vnet_id=a["id"],nsg_id=allow["id"])
        ds=make("snet-data","Subnet","10.30.1.0/24",vnet_id=b["id"],route_table_id=rt["id"])
        hvm=make("vm-hub","Virtual Machine",subnet_id=hs["id"],ip="10.10.1.4")
        avm=make("vm-app","Virtual Machine",subnet_id=aps["id"],ip="10.20.1.4")
        dvm=make("vm-data","Virtual Machine",subnet_id=ds["id"],ip="10.30.1.4")
        make("peer-hub-app","VNet Peering",vnet_a=hub["id"],vnet_b=a["id"])
        make("peer-hub-data","VNet Peering",vnet_a=hub["id"],vnet_b=b["id"])
        return {"group":group,"cases":[{"source":hvm["id"],"destination":avm["id"],"port":443,"expected":True},{"source":hvm["id"],"destination":avm["id"],"port":22,"expected":False},{"source":avm["id"],"destination":dvm["id"],"port":443,"expected":False}]}

class ActionIn(BaseModel):
    action:str=Field(min_length=1,max_length=64)
    data:dict=Field(default_factory=dict)
@app.get("/api/session")
def session(request:Request):return {"enabled":security.login_enabled(),"authenticated":not security.login_enabled() or security.valid(request),"docker_enabled":runtime.enabled()}
@app.post("/api/login")
def login(request:Request,data:dict):return security.authenticate(request,data.get("password"))
@app.post("/api/logout")
def logout(request:Request):return security.logout(request)
@app.get("/api/catalog")
def catalog():return CAT
@app.get("/api/workspace")
def workspace():
    with connect() as c:
        return read_setting(c,"workspace",{"subscription":"Learning subscription","tenant":"Local directory","region":"local","currency":"Training credits","budget":100})
@app.put("/api/workspace")
def update_workspace(data:dict):
    from backend.services.network import checked_int
    value={"subscription":text(data,"subscription",required=True),"tenant":text(data,"tenant",required=True),"region":text(data,"region","local",40,True),"currency":"Training credits","budget":checked_int(data.get("budget",100),0,1000000,"Budget")}
    if not re.fullmatch(r"[a-zA-Z0-9 -]+",value["region"]):fail("Region must contain letters, numbers, spaces or hyphens.")
    with connect() as c:set_setting(c,"workspace",value);event(c,"Updated workspace settings")
    return value
@app.get("/api/cost")
def cost():
    with connect() as c:
        rows=all_rows(c);budget=read_setting(c,"workspace",{"budget":100}).get("budget",100)
    items=[{"resource":r["name"],"kind":r["kind"],"credits":CAT[r["kind"]]["training_cost"]} for r in rows if CAT[r["kind"]]["training_cost"]]
    total=sum(x["credits"] for x in items)
    return {"total":total,"budget":budget,"items":items,"note":"Arbitrary training credits per month, not Azure pricing or a bill."}
@app.get("/api/resources/{rid}")
def get_resource(rid:str):
    with connect() as c:
        rows=all_rows(c);r=next((x for x in rows if x["id"]==rid),None)
        if not r:fail("Resource not found.",404)
        return {"resource":r,"effective_lock":effective_lock(r,rows),"local_runtime":entries(c,rid,"local_runtime")}
@app.post("/api/resources/{rid}/actions")
def resource_action(rid:str,body:ActionIn):
    with connect() as c:
        c.execute("BEGIN IMMEDIATE");rows=all_rows(c);r=next((x for x in rows if x["id"]==rid),None)
        if not r:fail("Resource not found.",404)
        a=body.action;d=body.data
        if a=="set_lock":
            val=d.get("lock")
            if val not in ("None","CanNotDelete","ReadOnly"):fail("Invalid lock.")
            new=dict(r["config"],lock=val)
            c.execute("UPDATE resources SET config=? WHERE id=?",(json.dumps(new),rid))
            event(c,"Set lock "+val+": "+r["name"]);return {"message":"Lock updated","lock":val}
        if a not in CAT[r["kind"]]["actions"] and a!="inspect":fail("Action is not supported for this resource.",404)
        readonly={"inspect","metrics","route_test","waf_test","identity_test","policy_check","logs_query","storage_list","dns_list","dns_resolve","image_list","sql_list","secret_list","repo_history","aks_list","backup_list","pipeline_history","pipeline_yaml","terraform_export","ansible_preview","ansible_export","local_status","app_request","static_history","effective_network"}
        if effective_lock(r,rows)=="ReadOnly" and a not in readonly:fail("Read-only lock blocks this action.",409)
        if a.startswith("local_"):
            out=runtime.action(r,a,d.get("confirm") is True)
            put(c,rid,"local_runtime","current",out);return {"message":"Local runtime response","runtime":out}
        out=execute(c,r,a,d,rows)
        if a not in readonly:event(c,"Action "+a+": "+r["name"])
        return out
@app.post("/api/labs/platform",status_code=201)
def platform_lab():
    with connect() as c:
        c.execute("BEGIN IMMEDIATE")
        if any(x["kind"]=="Resource Group" and x["name"]=="lab-platform" for x in all_rows(c)):fail("Platform lab already exists.",409)
        g="lab-platform"
        def make(n,k,cidr=None,**config):return add(c,ResourceIn(name=n,kind=k,resource_group=g,cidr=cidr,config=config))
        make(g,"Resource Group")
        v=make("vnet-platform","Virtual Network","10.40.0.0/16")
        subnet=make("snet-gateway","Subnet","10.40.1.0/24",vnet_id=v["id"])
        vm_sub=make("snet-workload","Subnet","10.40.2.0/24",vnet_id=v["id"])
        vm=make("vm-platform","Virtual Machine",subnet_id=vm_sub["id"])
        store=make("stplatform","Storage Account",sku="Standard_LRS")
        plan=make("asp-platform","App Service Plan")
        web=make("app-primary","App Service",plan=plan["id"])
        backup=make("app-secondary","App Service",plan=plan["id"])
        waf=make("waf-platform","WAF Policy")
        gateway=make("agw-platform","Application Gateway",subnet=subnet["id"],backends=[web["id"]],backend_protocol="HTTP",backend_port=80,waf=waf["id"])
        fd=make("afd-platform","Front Door",backends=[gateway["id"],backup["id"]],waf=waf["id"])
        func=make("func-platform","Function App",storage=store["id"])
        aks=make("aks-platform","AKS Cluster",subnet=vm_sub["id"])
        user=make("learner","Entra User")
        make("reader-app","Role Assignment",principal=user["id"],role="Reader",scope="Resource",scope_id=web["id"])
        make("policy-tags","Policy Assignment",rule="Require tag",value="Environment")
        project=make("devops-platform","DevOps Project")
        repo=make("repo-platform","Git Repository",project=project["id"])
        pipeline=make("ci-cd-platform","CI/CD Pipeline",repository=repo["id"],target=web["id"])
        vault=make("backup-platform","Recovery Services Vault",target=web["id"])
        alert=make("alert-platform","Monitor Alert",target=web["id"],threshold=50)
        make("logs-platform","Log Analytics Workspace")
        make("tf-platform","Terraform Workspace",targets=[web["id"],v["id"]])
        make("ansible-platform","Ansible Playbook",targets=[vm["id"]])
        return {"message":"Platform scenario deployed","group":g,"front_door":fd["id"],"pipeline":pipeline["id"],"vault":vault["id"],"user":user["id"],"app":web["id"],"alert":alert["id"],"function":func["id"],"aks":aks["id"],"storage":store["id"]}

class ReviewIn(BaseModel):
    resource:ResourceIn
    edit_id:str|None=None
@app.post("/api/review-resource")
def review_resource(body:ReviewIn):
    """Run the same resource validator without modifying persisted state."""
    with connect() as c:
        rows=all_rows(c);r=body.resource
        old=next((x for x in rows if x["id"]==body.edit_id),None) if body.edit_id else None
        if body.edit_id and not old:fail("Resource not found.",404)
        if old and effective_lock(old,rows)=="ReadOnly":fail("Read-only lock blocks configuration changes.",409)
        if old and r.config.get("lock",old["config"].get("lock","None"))!=old["config"].get("lock","None"):fail("Use the resource lock action to change locks.")
        if not old and any(x["kind"]=="Resource Group" and x["name"]==r.resource_group and x["config"].get("lock")=="ReadOnly" for x in rows) and r.kind!="Resource Group":fail("Resource group is read-only.",409)
        candidate=record(r,rows,old)
        return {"valid":True,"resource":candidate,"message":"Configuration validation passed. No resource created yet."}
@app.post("/api/labs/advanced",status_code=201)
def advanced_lab():
    with connect() as c:
        c.execute("BEGIN IMMEDIATE")
        g="lab-advanced"
        if any(x["kind"]=="Resource Group" and x["name"]==g for x in all_rows(c)):fail("Advanced lab already exists.",409)
        def make(n,k,cidr=None,**config):return add(c,ResourceIn(name=n,kind=k,resource_group=g,cidr=cidr,config=config))
        make(g,"Resource Group")
        v=make("vnet-advanced","Virtual Network","10.60.0.0/16")
        gs=make("snet-gateway-advanced","Subnet","10.60.1.0/24",vnet_id=v["id"])
        ws=make("snet-workloads","Subnet","10.60.2.0/24",vnet_id=v["id"])
        vm=make("vm-web-advanced","Virtual Machine",subnet_id=ws["id"],ip="10.60.2.4")
        plan=make("asp-advanced","App Service Plan")
        app=make("app-advanced","App Service",plan=plan["id"],auth_provider="Microsoft Entra ID",auth_required=True)
        store=make("stadvanced","Storage Account",sku="Standard_LRS",static_website=True)
        static=make("swa-advanced","Static Web App")
        aks=make("aks-advanced","AKS Cluster",subnet=ws["id"],ingress="Private",ingress_path="/aks",ingress_controller="NGINX (practice)")
        publicaks=make("aks-public-advanced","AKS Cluster",subnet=ws["id"],ingress="Public",ingress_path="/public-aks")
        lb=make("ilb-aks-advanced","Load Balancer",subnet=ws["id"],backends=[aks["id"]],frontend_port=443,backend_port=443)
        waf=make("waf-advanced","WAF Policy")
        gw=make("agw-advanced","Application Gateway",subnet=gs["id"],configuration_model="Advanced",waf=waf["id"],
            listeners=[{"name":"https-web","protocol":"HTTPS","port":443}],
            pools=[{"name":"web-pool","targets":[vm["id"]]}],
            probes=[{"name":"web-health","path":"/health"}],
            backend_settings=[{"name":"http-backend","protocol":"HTTP","port":80,"probe":"web-health"}],
            routing_rules=[{"name":"web-rule","listener":"https-web","pool":"web-pool","settings":"http-backend","type":"Path-based","path":"/server","priority":100}])
        paths=[("server","/server",gw,False),("app","/app",app,False),("aks","/aks",lb,True),("public-aks","/public-aks",publicaks,False),("storage","/storage",store,False),("static","/static",static,False)]
        fd=make("afd-advanced","Front Door",sku="Premium",configuration_model="Advanced",waf=waf["id"],
            origin_groups=[{"name":n+"-group"} for n,p,t,pl in paths],
            origins=[{"name":n+"-origin","group":n+"-group","target":t["id"],"private_link":pl,"private_approval":"Approved" if pl else "Pending"} for n,p,t,pl in paths],
            routing_rules=[{"name":n+"-route","group":n+"-group","path":p,"priority":100+i*10} for i,(n,p,t,pl) in enumerate(paths)])
        return {"message":"Advanced reference architecture deployed","group":g,"front_door":fd["id"],"gateway":gw["id"],"routes":[{"path":p,"target":t["name"],"private_link":pl} for n,p,t,pl in paths]}
