"""Typed service catalog, configuration validation and learning metadata."""
from .network import fail, net, addr, checked_int
import re
BASE=("Resource Group","Virtual Network","Subnet","Virtual Machine","Storage Account","Network Security Group","Route Table","VNet Peering")
def f(key,label,typ="text",default=None,**kw):
    return dict(key=key,label=label,type=typ,default=default,**kw)
def opt(k,l,choices,default=None,**kw):return f(k,l,"select",default if default is not None else choices[0],options=choices,**kw)
def ref(k,l,kinds,required=False,**kw):return f(k,l,"ref","",kinds=kinds.split("|"),required=required,**kw)
def refs(k,l,kinds,required=False,**kw):return f(k,l,"refs",[],kinds=kinds.split("|"),required=required,**kw)
def num(k,l,d,lo,hi,**kw):return f(k,l,"number",d,min=lo,max=hi,**kw)
def flag(k,l,d=False,**kw):return f(k,l,"bool",d,**kw)
def txt(k,l,d="",**kw):return f(k,l,"text",d,**kw)
def svc(group,description,fields,actions=(),cost=0):return dict(group=group,description=description,fields=fields,actions=list(actions),training_cost=cost)
STATE=opt("health","Modeled health",["Healthy","Unhealthy","Disabled"])
BACKEND="Application Gateway|Load Balancer|App Service|Function App|AKS Cluster|Storage Account|Virtual Machine|Container Instance"
CAT={
"Resource Group":svc("Management","Resource lifecycle scope and inherited locks.",[txt("owner","Owner label",""),txt("environment","Environment","Learning")]),
"Virtual Network":svc("Networking","IPv4 address planning, DNS options and network isolation.",[txt("dns_servers","Custom DNS servers (comma-separated)"),flag("ddos","DDoS protection plan (modeled)"),opt("encryption","VNet encryption",["Disabled","Allow unencrypted","Drop unencrypted"])]),
"Subnet":svc("Networking","Subnet allocation, security and routing associations.",[opt("delegation","Service delegation",["None","Microsoft.Web/serverFarms","Microsoft.ContainerInstance/containerGroups","Microsoft.DBforPostgreSQL/flexibleServers"]),flag("private_endpoint_policies","Private endpoint network policies",False),opt("service_endpoint","Service endpoint",["None","Microsoft.Storage","Microsoft.Sql","Microsoft.KeyVault"])]),
"Virtual Machine":svc("Compute","VM configuration, NIC-level NSG, private IP, start and stop.",[opt("os","Image",["Ubuntu 24.04 LTS","Windows Server 2022","Debian 12"]),opt("size","VM size",["Standard_B1s","Standard_B2s","Standard_D2s_v5","Standard_D4s_v5"]),opt("zone","Availability zone",["None","1","2","3"]),opt("auth","Authentication type",["SSH public key","Password (not stored)"]),num("disk_gb","OS disk GiB",32,16,2048),opt("disk_type","OS disk type",["Standard SSD","Premium SSD","Standard HDD"]),flag("boot_diagnostics","Boot diagnostics",True),flag("identity","System-assigned identity"),ref("public_ip","Public IP resource","Public IP Address"),opt("patch","Patch mode",["Automatic","Manual"])],["vm_state","metrics"],12),
"Storage Account":svc("Storage & data","Storage configuration and simulated blob, queue and table operations.",[opt("performance","Performance",["Standard","Premium"]),opt("tier","Default access tier",["Hot","Cool","Cold"]),flag("https_only","Secure transfer required",True),flag("public_access","Allow public blob access",False),flag("versioning","Blob versioning",True),num("soft_delete","Soft delete retention (days)",7,0,365),flag("network_public","Public network access",True),ref("private_endpoint","Private endpoint","Private Endpoint"),STATE],["storage_put","storage_list","storage_delete","local_start","local_status","local_stop","metrics"],3),
"Network Security Group":svc("Networking","Ordered inbound/outbound filtering and effective rule checks.",[flag("flow_logs","Flow logs (modeled)")]),
"Route Table":svc("Networking","User-defined routing and subnet association.",[flag("propagate_bgp","Propagate gateway routes",True)]),
"VNet Peering":svc("Networking","Direct network connectivity (two directions modeled together).",[flag("allow_forwarded","Allow forwarded traffic"),flag("gateway_transit","Allow gateway transit"),flag("use_remote_gateway","Use remote gateways")]),
"Public IP Address":svc("Networking","Configure a simulated public frontend IP.",[opt("sku","SKU",["Standard","Basic (legacy)"]),opt("allocation","Allocation",["Static","Dynamic (legacy)"]),opt("zone","Zone",["Zone-redundant","1","2","3","None"]),txt("ip","Documentation IP address","192.0.2.10"),txt("dns_label","DNS label")],[],1),
"Network Interface":svc("Networking","Configure NIC, subnet, private IP and public IP association.",[ref("subnet","Subnet","Subnet",True),txt("private_ip","Private IPv4",""),ref("nsg","NSG","Network Security Group"),ref("public_ip","Public IP","Public IP Address"),flag("ip_forwarding","IP forwarding"),flag("accelerated","Accelerated networking")]),
"NAT Gateway":svc("Networking","Set modeled outbound translation and subnet association.",[refs("subnets","Associated subnets","Subnet",True),ref("public_ip","Public IP","Public IP Address",True),num("idle_timeout","Idle timeout (minutes)",4,4,120)],[],10),
"VPN Gateway":svc("Networking","Configure gateway type and site-to-site connectivity.",[ref("vnet","Virtual network","Virtual Network",True),ref("public_ip","Public IP","Public IP Address",True),opt("sku","Gateway SKU",["VpnGw1","VpnGw2","VpnGw3"]),opt("vpn_type","VPN type",["Route-based","Policy-based"]),flag("bgp","Enable BGP"),txt("remote_cidr","Remote network CIDR","172.16.0.0/16"),txt("remote_ip","Remote gateway (documentation IP)","198.51.100.20")],["inspect"],25),
"Private Endpoint":svc("Networking","Model private connectivity to PaaS resources.",[ref("subnet","Subnet","Subnet",True),ref("target","Target resource","Storage Account|SQL Database|Key Vault|App Service|Container Registry",True),opt("status","Connection approval",["Approved","Pending","Rejected"]),txt("ip","Private IPv4 address",""),ref("dns_zone","Private DNS zone","DNS Zone")],["inspect"],3),
"DNS Zone":svc("Networking","Manage a modeled DNS record set and resolve names.",[txt("domain","Zone domain","lab.example"),opt("visibility","Visibility",["Private","Public"]),refs("vnets","Linked VNets","Virtual Network")],["dns_set","dns_resolve","dns_list","dns_delete"],1),
"Load Balancer":svc("Networking","Layer-4 frontend, backend pool, probes and port mapping.",[opt("sku","SKU",["Standard","Gateway"]),opt("type","Frontend type",["Internal","Public"]),ref("public_ip","Public frontend IP","Public IP Address"),ref("subnet","Internal subnet","Subnet"),refs("backends","Backend VMs / services","Virtual Machine|Container Instance",True),opt("protocol","Protocol",["TCP","UDP"]),num("frontend_port","Frontend port",80,1,65535),num("backend_port","Backend port",80,1,65535),opt("probe_protocol","Probe protocol",["TCP","HTTP","HTTPS"]),txt("probe_path","Probe path","/health"),num("probe_interval","Probe interval (seconds)",5,5,300),flag("floating_ip","Floating IP"),STATE],["route_test","metrics"],8),
"Application Gateway":svc("Networking","Layer-7 listener, backend settings, path matching, probes and WAF.",[opt("sku","Tier",["Standard_v2","WAF_v2"]),ref("subnet","Gateway subnet","Subnet",True),ref("public_ip","Public frontend IP","Public IP Address"),refs("backends","Backend pool",BACKEND,True),opt("protocol","Listener protocol",["HTTPS","HTTP"]),num("frontend_port","Listener port",443,1,65535),opt("backend_protocol","Backend protocol",["HTTP","HTTPS"]),num("backend_port","Backend port",80,1,65535),txt("path","Route path prefix","/"),txt("probe_path","Health probe path","/health"),num("timeout","Request timeout (seconds)",30,1,86400),num("capacity","Instance count",2,1,125),flag("autoscale","Autoscaling",True),ref("waf","WAF policy","WAF Policy"),STATE],["route_test","metrics"],18),
"Front Door":svc("Networking","Global entry endpoint, origin selection, health probes and optional WAF.",[opt("sku","Tier",["Standard","Premium"]),txt("endpoint","Training hostname","lab.example"),refs("backends","Origins (ordered: primary, then failover)",BACKEND,True),opt("routing","Routing policy",["Priority failover","First healthy"]),opt("protocol","Accepted protocol",["HTTPS","HTTP","Both"]),opt("backend_protocol","Forwarding protocol",["HTTPS","HTTP"]),num("backend_port","Origin port",443,1,65535),txt("path","Route path prefix","/"),txt("probe_path","Health probe path","/health"),num("probe_interval","Probe interval (seconds)",30,5,300),flag("https_redirect","Redirect HTTP to HTTPS",True),flag("cache","Caching"),ref("waf","WAF policy","WAF Policy"),STATE],["route_test","metrics"],20),
"WAF Policy":svc("Security","Inspect safe training request categories against modeled WAF settings.",[opt("mode","Mode",["Prevention","Detection"]),flag("managed_rules","Managed rule set enabled",True),flag("block_sqli","Block SQL injection category",True),flag("block_xss","Block XSS category",True),flag("block_bot","Block suspicious bot category",False)],["waf_test"],5),
"App Service Plan":svc("Compute","Configure compute tier and instance count for web apps.",[opt("os","Operating system",["Linux","Windows"]),opt("sku","Pricing tier",["F1","B1","S1","P1v3"]),num("instances","Worker instances",1,1,30),flag("zone_redundancy","Zone redundancy")],[],7),
"App Service":svc("Compute","Web app settings, deployment metadata, health checks and optional real sample container.",[ref("plan","App Service plan","App Service Plan",True),opt("runtime","Runtime stack",["Python 3.12","Node.js 22","Custom container",".NET 8"]),opt("status","Power state",["Running","Stopped"]),txt("hostname","Training hostname","web.lab.example"),flag("https_only","HTTPS only",True),flag("always_on","Always On"),txt("health_path","Health check path","/health"),ref("integration","VNet integration subnet","Subnet"),flag("public_access","Public access",True),flag("identity","Managed identity"),STATE],["vm_state","metrics","local_start","local_status","local_stop"],4),
"Function App":svc("Compute","Configure a functions host and exercise safe built-in handlers.",[ref("storage","Storage account","Storage Account",True),opt("runtime","Runtime",["Python","Node.js",".NET"]),opt("plan","Hosting plan",["Flex Consumption","Consumption","Premium","Dedicated"]),opt("trigger","Trigger type",["HTTP","Timer","Queue"]),opt("handler","Training handler",["Echo","Character count","Sum comma-separated numbers"]),flag("https_only","HTTPS only",True),STATE],["function_invoke","metrics"],2),
"Container Registry":svc("Containers","Configure registry settings and practice image inventory management.",[opt("sku","SKU",["Basic","Standard","Premium"]),flag("admin_enabled","Admin user enabled"),flag("public_access","Public network access",True),flag("anonymous_pull","Anonymous pull"),opt("retention","Untagged manifest retention",["Disabled","7 days","30 days"])],["image_push","image_list","image_delete"],5),
"Container Instance":svc("Containers","Container group configuration and optional sample local workload.",[txt("image","Training image reference","nginxinc/nginx-unprivileged:stable-alpine"),num("cpu","CPU cores",1,1,8),num("memory","Memory GiB",1,1,16),num("port","Container port",8080,1,65535),opt("restart","Restart policy",["Always","OnFailure","Never"]),opt("status","Power state",["Running","Stopped"]),ref("subnet","Optional subnet","Subnet"),STATE],["vm_state","local_start","local_status","local_stop","metrics"],4),
"AKS Cluster":svc("Containers","Configure AKS network profile, node pools, ingress and simulate rollout.",[opt("sku","Cluster tier",["Free","Standard","Premium"]),txt("version","Training Kubernetes version","1.31"),num("nodes","System node count",1,1,30),opt("size","Node VM size",["Standard_B2s","Standard_D2s_v5","Standard_D4s_v5"]),opt("network_plugin","Network plugin",["Azure CNI","Azure CNI Overlay","Kubenet (legacy)"]),opt("network_policy","Network policy",["None","Calico","Cilium","Azure"]),ref("subnet","Node subnet","Subnet"),txt("service_cidr","Service CIDR","10.96.0.0/16"),txt("pod_cidr","Pod CIDR","10.244.0.0/16"),flag("private_cluster","Private API server"),opt("ingress","Ingress exposure",["Public","Private","None"]),flag("rbac","Kubernetes RBAC",True),flag("autoscale","Cluster autoscaler"),num("min_nodes","Minimum nodes",1,1,30),num("max_nodes","Maximum nodes",3,1,30),STATE],["aks_deploy","aks_scale","aks_list","metrics"],24),
"SQL Database":svc("Storage & data","Model SQL settings and interact with training records, not a SQL server.",[txt("server","Logical server name","sql-lab"),opt("sku","Service tier",["Basic","General Purpose","Business Critical","Hyperscale"]),num("storage_gb","Maximum storage GiB",32,1,4096),flag("public_access","Public network access",False),flag("tls","Require TLS",True),flag("auditing","Auditing",True),num("retention","Backup retention (days)",7,1,35),STATE],["sql_insert","sql_list","sql_delete","metrics"],9),
"Key Vault":svc("Security","Model access configuration; store only dummy secret markers, never real credentials.",[opt("sku","Tier",["Standard","Premium"]),opt("permission_model","Permission model",["Azure RBAC","Vault access policy"]),flag("purge_protection","Purge protection",True),num("retention","Soft delete retention (days)",90,7,90),flag("public_access","Public network access",False)],["secret_register","secret_list","secret_delete"],2),
"Entra User":svc("Identity","Simulated directory user; no external account is created.",[txt("upn","User principal name","learner@lab.example"),txt("display_name","Display name","Learner"),flag("enabled","Account enabled",True),flag("mfa","MFA registered"),opt("user_type","User type",["Member","Guest"])],["identity_test"]),
"Entra Group":svc("Identity","Model directory group membership.",[opt("type","Group type",["Security","Microsoft 365"]),refs("members","User members","Entra User"),txt("description","Description")],[]),
"Managed Identity":svc("Identity","Model a system or user assigned principal.",[opt("type","Identity type",["System assigned","User assigned"]),ref("owner","Associated resource","Virtual Machine|App Service|Function App|AKS Cluster")],[]),
"Role Assignment":svc("Identity","Simulated access assignment at subscription, group or resource scope.",[ref("principal","Principal","Entra User|Entra Group|Managed Identity",True),opt("role","Role",["Reader","Contributor","Owner","Network Contributor","Storage Blob Data Contributor"]),opt("scope","Scope",["Subscription","Resource Group","Resource"]),ref("scope_id","Scope resource (if applicable)","Resource Group|"+ "|".join(BASE[1:])+"|App Service|AKS Cluster|SQL Database|Key Vault|Front Door|Function App")],["inspect"]),
"Policy Assignment":svc("Management","Evaluate modeled policy compliance for the resource inventory.",[opt("rule","Policy rule",["Require tag","Allowed region","Deny public storage","Require HTTPS"]),txt("value","Tag key / allowed region","Environment"),opt("effect","Effect (assessment only)",["Audit","Deny"]),ref("scope","Resource group scope (optional)","Resource Group")],["policy_check"]),
"Log Analytics Workspace":svc("Operations","Configure log retention and query recent local activity events.",[num("retention","Retention days",30,30,730),opt("sku","Pricing tier",["PerGB2018","Capacity reservation"])],["logs_query"],2),
"Monitor Alert":svc("Operations","Evaluate a synthetic metric against a configured threshold.",[ref("target","Monitored resource",BACKEND+"|AKS Cluster",True),opt("metric","Metric",["CPU percentage","Memory percentage","Request count","HTTP errors"]),opt("operator","Condition",["Greater than","Less than"]),num("threshold","Threshold",80,0,100000),opt("severity","Severity",["0 Critical","1 Error","2 Warning","3 Informational"]),flag("enabled","Enabled",True)],["alert_evaluate"]),
"Recovery Services Vault":svc("Operations","Capture modeled recovery points and rehearse RPO/RTO outcomes.",[ref("target","Protected resource","Virtual Machine|App Service|SQL Database|Storage Account|AKS Cluster",True),opt("redundancy","Backup redundancy",["LRS","GRS","ZRS"]),num("frequency","Backup interval (hours)",24,1,168),num("retention","Retention days",30,1,3650),num("rpo","Target RPO (minutes)",60,0,10080),num("rto","Target RTO (minutes)",120,1,10080),txt("secondary_region","Recovery region","centralindia")],["backup_create","backup_list","dr_test"],4),
"DevOps Project":svc("DevOps","Configure a simulated Azure DevOps project and development process.",[opt("visibility","Visibility",["Private","Public"]),opt("process","Process",["Agile","Scrum","Basic","CMMI"]),opt("version_control","Version control",["Git"]),txt("description","Description")]),
"Git Repository":svc("DevOps","Repository metadata and modeled branch protection.",[ref("project","DevOps project","DevOps Project",True),txt("branch","Default branch","main"),flag("review_required","Require pull request review",True),num("reviewers","Minimum reviewers",1,0,10),flag("build_validation","Require build validation",True)],["repo_commit","repo_history"]),
"CI/CD Pipeline":svc("DevOps","Simulate build, scan, approval gate and target deployment with persisted runs.",[ref("repository","Git repository","Git Repository",True),ref("target","Deployment target","App Service|AKS Cluster|Function App|Container Instance|Virtual Machine",True),opt("build","Build template",["Python","Node.js","Docker"]),flag("code_scan","Code scan",True),opt("scan_scenario","Training scan result",["Clean","High severity finding"]),flag("approval","Manual approval required",True),opt("environment","Environment",["Development","Staging","Production"])],["pipeline_run","pipeline_approve","pipeline_reject","pipeline_history","pipeline_yaml"]),
"Terraform Workspace":svc("DevOps","Generate a safe local-only Terraform configuration and plan preview.",[txt("workspace","Workspace name","learning"),refs("targets","Resources to model",BACKEND+"|Virtual Network|Subnet|Storage Account|AKS Cluster",True),opt("backend","State backend",["Local"]),flag("approval","Require plan approval",True)],["terraform_plan","terraform_apply","terraform_export"]),
"Ansible Playbook":svc("DevOps","Generate a localhost-only Ansible learning playbook and preview its tasks.",[refs("targets","Training inventory","Virtual Machine|App Service|Container Instance",True),opt("task","Training task",["Install package (dry run)","Configure web service (dry run)","Check service status (dry run)"]),txt("package","Package / service","nginx")],["ansible_preview","ansible_export"]),
}
from .advanced_catalog import augment
augment(CAT)
for _k in ("Virtual Machine","Virtual Network","Subnet","Route Table","Network Security Group"):
    CAT[_k]["actions"].append("effective_network")
GROUPS=list(dict.fromkeys(v["group"] for v in CAT.values()))
def validate_value(field,v,ix):
    t=field["type"];label=field["label"]
    if t=="bool":
        if not isinstance(v,bool):fail(label+" must be true or false.")
    elif t=="number":v=checked_int(v,field["min"],field["max"],label)
    elif t=="select":
        if v not in field["options"]:fail("Invalid "+label+".")
    elif t in ("ref","refs"):
        if t=="ref":
            if v is None:v=""
            if not isinstance(v,str):fail("Invalid "+label+".")
            values=[v] if v else []
        else:
            if not isinstance(v,list) or len(v)>100 or any(not isinstance(x,str) for x in v):fail("Invalid "+label+".")
            if len(v)!=len(set(v)):fail("Duplicate references in "+label+".")
            values=v
        if field.get("required") and not values:fail(label+" is required.")
        for rid in values:
            if rid not in ix or ix[rid]["kind"] not in field["kinds"]:fail("Select valid "+label+".")
    elif t=="records":
        if not isinstance(v,list) or len(v)>50 or any(not isinstance(x,dict) for x in v):fail(label+" requires up to 50 configuration rows.")
        v=[{f["key"]:validate_value(f,row.get(f["key"],f["default"]),ix) for f in field["fields"]} for row in v]
        names=[row.get("name","").lower() for row in v]
        if len(names)!=len(set(names)):fail(label+" names must be unique.")
    else:
        if not isinstance(v,str) or len(v)>500:fail(label+" must be text under 500 characters.")
        v=v.strip()
        if field.get("required") and not v:fail(label+" is required.")
    return v
def validate_fields(kind,data,rows):
    ix={r["id"]:r for r in rows}
    result={field["key"]:validate_value(field,data.get(field["key"],field["default"]),ix) for field in CAT[kind]["fields"]}
    tags=data.get("tags",{})
    if not isinstance(tags,dict) or len(tags)>25 or any(not isinstance(k,str) or not k or len(k)>100 or not isinstance(v,str) or len(v)>256 for k,v in tags.items()):fail("Tags must be up to 25 text key/value pairs.")
    result["tags"]=tags
    lock=data.get("lock","None")
    if lock not in ("None","CanNotDelete","ReadOnly"):fail("Invalid resource lock.")
    result["lock"]=lock
    return result
def cross_validate(r,rows):
    k=r["kind"];c=r["config"];ix={x["id"]:x for x in rows}
    if k=="Public IP Address":
        addr(c["ip"])
    if k in ("Network Interface","Private Endpoint") and c.get("private_ip" if k=="Network Interface" else "ip"):
        ip=addr(c.get("private_ip" if k=="Network Interface" else "ip"));n=net(ix[c["subnet"]]["cidr"])
        if ip not in n or int(ip)<int(n.network_address)+4 or ip==n.broadcast_address:fail("IP must be usable in selected subnet.")
    if k=="VPN Gateway":net(c["remote_cidr"]);addr(c["remote_ip"])
    if k=="AKS Cluster":
        if net(c["service_cidr"]).overlaps(net(c["pod_cidr"])):fail("Service and pod CIDRs overlap.")
        if c["subnet"] and net(ix[c["subnet"]]["cidr"]).overlaps(net(c["service_cidr"])):fail("Service CIDR overlaps node subnet.")
        if c["min_nodes"]>c["max_nodes"] or (c["autoscale"] and not c["min_nodes"]<=c["nodes"]<=c["max_nodes"]):fail("Node count must fit autoscaler range.")
    if k in ("Application Gateway","Front Door") and (not c["path"].startswith("/") or not c["probe_path"].startswith("/")):fail("Route and probe paths must start with /.")
    if k=="Load Balancer":
        if c["type"]=="Internal" and not c["subnet"]:fail("Internal load balancer requires a subnet.")
        if c["type"]=="Public" and not c["public_ip"]:fail("Public load balancer requires a public IP resource.")
    if k=="Role Assignment":
        if c["scope"]!="Subscription" and not c["scope_id"]:fail("Select a scope resource.")
        if c["scope"]=="Resource Group" and ix[c["scope_id"]]["kind"]!="Resource Group":fail("Select a resource group.")
    if k=="VNet Peering" and c["gateway_transit"] and c["use_remote_gateway"]:fail("Do not configure gateway transit and remote gateway on the same modeled link.")
    if k=="DNS Zone" and not re.fullmatch(r"[A-Za-z0-9.-]+\.[A-Za-z]{2,}",c["domain"]):fail("Enter a domain such as lab.example.")
    if k=="Entra User" and ("@" not in c["upn"] or " " in c["upn"]):fail("Enter a user principal name.")
    from .advanced_engine import validate_advanced, backend_ids
    validate_advanced(r,rows)
    # Reject cycles in edge forwarding graph.
    if k in ("Front Door","Application Gateway","Load Balancer"):
        def visit(rid,seen):
            if rid==r["id"]:fail("Routing backends form a cycle.")
            if rid in seen:return
            x=ix.get(rid)
            if x and x["kind"] in ("Front Door","Application Gateway","Load Balancer"):
                for child in backend_ids(x):visit(child,seen|{rid})
        for rid in backend_ids(r):visit(rid,set())
    return r
def dependency(r,other_id):
    c=r["config"]
    def visit(v):
        if isinstance(v,list):return any(visit(x) for x in v)
        if isinstance(v,dict):return any(visit(x) for x in v.values())
        return v==other_id
    return any(visit(v) for k,v in c.items() if k not in ("tags","rules","routes"))
def effective_lock(r,rows):
    locks=[r["config"].get("lock","None")]
    if r["kind"]!="Resource Group":locks.extend(x["config"].get("lock","None") for x in rows if x["kind"]=="Resource Group" and x["name"]==r["resource_group"])
    return "ReadOnly" if "ReadOnly" in locks else "CanNotDelete" if "CanNotDelete" in locks else "None"
