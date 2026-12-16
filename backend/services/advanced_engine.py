"""Named edge configuration and deeper learning checks; never contacts an endpoint."""
import hashlib
from ipaddress import ip_address
from .network import fail,net,addr,checked_int
def backend_ids(r):
    c=r["config"]
    if c.get("configuration_model")=="Advanced":
        return ([o["target"] for o in c.get("origins",[])] if r["kind"]=="Front Door" else [t for p in c.get("pools",[]) for t in p["targets"]])
    return c.get("backends",[])
def names(c,k):return {x["name"]:x for x in c.get(k,[])}
def lookup(d,key,label):
    if key not in d:fail("Unknown "+label+": "+str(key))
def prefix(s):
    if not isinstance(s,str) or not s.startswith("/"):fail("Path prefix must start with /.")
def priorities(items,key="priority"):
    if len({x[key] for x in items})!=len(items):fail("Routing rule priorities must be unique.")
def validate_advanced(r,rows):
    c=r["config"];k=r["kind"];ix={x["id"]:x for x in rows}
    if k in ("Front Door","Application Gateway"):
        if c["configuration_model"]=="Simple" and not c.get("backends"):fail("Select at least one backend for Simple mode.")
        if c["configuration_model"]=="Advanced":
            if k=="Front Door":
                groups=names(c,"origin_groups");origins=c["origins"];rules=c["routing_rules"]
                if not groups or not origins or not rules:fail("Advanced Front Door needs an origin group, origin and route.")
                for group in groups.values():
                    prefix(group["probe_path"])
                    if group["success_samples"]>group["sample_size"]:fail("Successful samples cannot exceed sample size.")
                for origin in origins:
                    lookup(groups,origin["group"],"origin group")
                    if origin["private_link"]:
                        if c["sku"]!="Premium":fail("Private Link training mode requires Front Door Premium.")
                        target=ix[origin["target"]]
                        if target["kind"] not in ("Storage Account","App Service","Load Balancer"):fail("Use an App Service, Storage or internal Load Balancer as the modeled Private Link origin.")
                        if target["kind"]=="Load Balancer" and target["config"].get("type")!="Internal":fail("Private Link load balancer must be internal.")
                priorities(rules)
                for rule in rules:lookup(groups,rule["group"],"origin group");prefix(rule["path"])
                for g in groups:
                    if not any(o["group"]==g for o in origins):fail("Every origin group needs an origin.")
            else:
                listeners=names(c,"listeners");pools=names(c,"pools");settings=names(c,"backend_settings");probes=names(c,"probes");rules=c["routing_rules"]
                if not listeners or not pools or not settings or not rules:fail("Advanced Application Gateway needs a listener, backend pool, backend setting and rule.")
                for p in probes.values():prefix(p["path"])
                for s in settings.values():
                    if s["probe"]:lookup(probes,s["probe"],"health probe")
                priorities(rules)
                for rule in rules:
                    lookup(listeners,rule["listener"],"listener");lookup(pools,rule["pool"],"pool");lookup(settings,rule["settings"],"backend setting");prefix(rule["path"])
                if c["autoscale_min"]>c["autoscale_max"]:fail("Autoscale minimum must not exceed maximum.")
    if k=="Virtual Machine":
        if len({d["lun"] for d in c["data_disks"]})!=len(c["data_disks"]):fail("Data disk LUNs must be unique.")
        if c["availability"]=="Availability zone" and c["zone"]=="None":fail("Select an availability zone.")
    if k=="Virtual Network" and c["dns_mode"]=="Custom":
        if not c["dns_servers"]:fail("Provide at least one custom DNS IP.")
        for x in c["dns_servers"].split(","):addr(x.strip())
    if k=="Storage Account":
        for x in c["allowed_networks"].split(","):
            if x.strip():net(x.strip())
        if c["point_in_time_restore"] and (not c["versioning"] or not c["change_feed"] or c["restore_days"]>=c["soft_delete"]):fail("Point-in-time restore practice requires versioning, change feed and restore days below blob soft-delete retention.")
    if k in ("App Service","Function App","Static Web App"):
        if c["auth_required"] and c["auth_provider"]=="None":fail("Select an identity provider when authentication is required.")
        priorities(c["access_rules"])
        for x in c["access_rules"]:net(x["cidr"])
        if k=="App Service" and sum(x["traffic_percent"] for x in c["slots"])>100:fail("Deployment slot traffic must total at most 100%.")
    if k=="AKS Cluster":
        if addr(c["dns_ip"]) not in net(c["service_cidr"]):fail("DNS service IP must be inside the service CIDR.")
        if c["ingress_ip"]:addr(c["ingress_ip"])
        prefix(c["ingress_path"])
        for p in c["node_pools"]:
            if p["min"]>p["max"] or (p["autoscale"] and not p["min"]<=p["count"]<=p["max"]):fail("Node pool autoscale range is invalid.")
        if c["workload_identity"] and not c["oidc"]:fail("Workload identity requires the OIDC issuer in this model.")
def request_inputs(d):
    protocol=d.get("protocol","HTTPS")
    if protocol not in ("HTTPS","HTTP","TCP","UDP"):fail("Invalid protocol.")
    port=checked_int(d.get("port",443),1,65535,"Port")
    path=d.get("path","/");prefix(path)
    host=d.get("host","*");source=d.get("source_ip","198.51.100.10")
    scope=d.get("scope","Public");category=d.get("category","Normal")
    authenticated=d.get("authenticated",False)
    if not isinstance(host,str) or len(host)>255 or scope not in ("Public","Private") or category not in ("Normal","SQL injection","XSS","Suspicious bot") or not isinstance(authenticated,bool):fail("Invalid request context.")
    return protocol,port,path,host,addr(source),scope,category,authenticated
def web_access(r,proto,path,src,scope,authenticated,host="*"):
    c=r["config"];k=r["kind"]
    if k=="AKS Cluster":
        if c.get("ingress")=="None":return False,"AKS ingress disabled."
        if c.get("ingress")=="Private" and scope!="Private":return False,"Private ingress is not reachable from public context."
        if not path.startswith(c.get("ingress_path","/")):return False,"No matching ingress path."
        if host!="*" and c.get("ingress_host") and host!=c["ingress_host"]:return False,"No matching ingress host."
        return True,"Modeled ingress accepted; Kubernetes data-plane connectivity is not verified."
    if k=="Storage Account":
        if not c.get("static_website"):return False,"Storage static website hosting is disabled."
        if not c.get("network_public",True) and scope!="Private":return False,"Public network access disabled."
        if scope=="Public" and c.get("network_default")=="Deny" and not any(str(x).strip() and src in net(x.strip()) for x in c.get("allowed_networks","").split(",")):return False,"Storage firewall default denies this source."
        return True,"Modeled static website endpoint accepted."
    if k not in ("App Service","Function App","Static Web App"):return True,"Modeled resource endpoint accepted."
    if not c.get("public_access",True) and scope!="Private":return False,"Public network access disabled."
    if scope=="Public":
        match=next((x for x in sorted(c.get("access_rules",[]),key=lambda x:x["priority"]) if src in net(x["cidr"])),None)
        decision=match["action"] if match else c.get("unmatched_access","Allow")
        if decision=="Deny":return False,"IP restriction denied: "+(match["name"] if match else "unmatched default")
    if c.get("auth_required",False) and not authenticated:return False,"Authentication required: modeled HTTP "+c.get("unauthenticated","401")
    if proto=="HTTP" and c.get("https_only",True):return True,"Modeled HTTPS redirect; no actual TLS negotiation."
    return True,"Access restrictions and authentication model permit this request."
def advanced_trace(r,rows,d):
    from .platform import healthy,waf_decision
    proto,port,path,host,src,scope,category,authenticated=request_inputs(d)
    ix={x["id"]:x for x in rows};steps=[]
    def add(x,ok,detail):
        steps.append({"resource":x["name"],"passed":bool(ok),"detail":detail});return bool(ok)
    def match_host(pattern):return pattern in ("","*") or host=="*" or pattern.lower()==host.lower()
    def check_waf(c):
        w=ix.get(c.get("waf"))
        if not w:return True
        ok,detail=waf_decision(w,category);return add(w,ok,"WAF training decision: "+detail)
    def walk(x,protocol,p,path_scope,seen,advanced=False):
        if x["id"] in seen or len(seen)>20:return add(x,False,"Routing cycle or depth limit")
        if not add(x,healthy(x),"Modeled resource healthy" if healthy(x) else "Resource unhealthy or stopped"):return False
        c=x["config"];k=x["kind"];mode=advanced or c.get("configuration_model")=="Advanced"
        if k not in ("Front Door","Application Gateway","Load Balancer"):
            if mode:ok,msg=web_access(x,protocol,path,src,path_scope,authenticated,host);return add(x,ok,msg)
            return add(x,True,"Selected modeled service endpoint; no actual network traffic sent.")
        if not check_waf(c):return False
        if c.get("configuration_model")!="Advanced" or k=="Load Balancer":
            if k=="Front Door" and protocol=="HTTP" and c.get("https_redirect"):protocol,p="HTTPS",443;add(x,True,"HTTP redirected to HTTPS")
            if c.get("protocol","HTTPS") not in ("Both",protocol) and not (k=="Load Balancer" and c.get("protocol")=="TCP" and protocol in ("HTTP","HTTPS")):return add(x,False,"Listener protocol mismatch")
            if k!="Front Door" and p!=c.get("frontend_port"):return add(x,False,"Frontend port mismatch")
            if k!="Load Balancer" and not path.startswith(c.get("path","/")):return add(x,False,"Route path mismatch")
            candidates=[ix[z] for z in c.get("backends",[]) if z in ix and healthy(ix[z])]
            if not candidates:return add(x,False,"No healthy backend/origin")
            chosen=candidates[0];add(x,True,"Selected first healthy backend: "+chosen["name"])
            return walk(chosen,c.get("backend_protocol",protocol),c.get("backend_port",p),"Private" if (k=="Application Gateway" and c.get("frontend_type")=="Private") or (k=="Load Balancer" and c.get("type")=="Internal") else path_scope,seen|{x["id"]},mode)
        if k=="Front Door":
            rule=next((z for z in sorted(c["routing_rules"],key=lambda z:z["priority"]) if z["enabled"] and match_host(z["host"]) and path.startswith(z["path"]) and z["protocol"] in ("Both",protocol)),None)
            if not rule:return add(x,False,"No matching enabled endpoint route.")
            if rule["redirect"] and protocol=="HTTP":protocol,p="HTTPS",443;add(x,True,"HTTP redirected to HTTPS.")
            add(x,True,"Matched route "+rule["name"]+" → origin group "+rule["group"])
            candidates=[]
            for o in c["origins"]:
                if o["group"]!=rule["group"]:continue
                target=ix.get(o["target"])
                good=o["enabled"] and o["probe_status"]=="Healthy" and target is not None and healthy(target) and (not o["private_link"] or o["private_approval"]=="Approved")
                add(x,good,"Origin "+o["name"]+": "+("eligible" if good else "excluded (disabled, unhealthy or private-link approval)"))
                if good:candidates.append(o)
            if not candidates:return add(x,False,"No eligible origin (simplified fail-closed model).")
            priority=min(o["priority"] for o in candidates);candidates=[o for o in candidates if o["priority"]==priority]
            key=str(d.get("request_key","training-request"))[:250];value=int(hashlib.sha256(key.encode()).hexdigest()[:12],16)%sum(o["weight"] for o in candidates)
            for o in candidates:
                value-=o["weight"]
                if value<0:chosen=o;break
            add(x,True,"Selected "+chosen["name"]+" (priority "+str(priority)+", deterministic weighted training selection)")
            forward=protocol if rule["forward"]=="Match request" else rule["forward"]
            return walk(ix[chosen["target"]],forward,chosen["https_port"] if forward=="HTTPS" else chosen["http_port"],"Private" if chosen["private_link"] else "Public",seen|{x["id"]},True)
        listeners=names(c,"listeners");pools=names(c,"pools");settings=names(c,"backend_settings");probes=names(c,"probes")
        rule=None
        for z in sorted(c["routing_rules"],key=lambda z:z["priority"]):
            l=listeners[z["listener"]]
            if z["enabled"] and l["enabled"] and l["protocol"]==protocol and l["port"]==p and match_host(l["hostname"]) and (l["frontend"]=="Public" or path_scope=="Private") and (z["type"]=="Basic" or path.startswith(z["path"])):rule=z;break
        if not rule:return add(x,False,"No listener/routing rule matched protocol, port, host, path and exposure.")
        s=settings[rule["settings"]];pool=pools[rule["pool"]]
        add(x,True,"Listener "+rule["listener"]+" → rule "+rule["name"]+" → pool "+pool["name"]+" → backend settings "+s["name"])
        if s["probe"] and probes[s["probe"]]["outcome"]!="Healthy":return add(x,False,"Custom health probe "+s["probe"]+" is unhealthy.")
        candidates=[ix[t] for t in pool["targets"] if t in ix and healthy(ix[t])]
        if not candidates:return add(x,False,"Backend pool has no healthy target.")
        chosen=candidates[0];add(x,True,"Selected healthy backend "+chosen["name"]+" using "+s["protocol"]+":"+str(s["port"]))
        return walk(chosen,s["protocol"],s["port"],"Private",seen|{x["id"]},True)
    ok=walk(r,proto,port,scope,set())
    # Origin exclusion steps may be false with successful overall request: they're selection decisions.
    return {"message":"Modeled request delivered" if ok else "Modeled request blocked","reachable":ok,"steps":steps,"note":"Educational modeled trace only. No real sockets, TLS, latency probes, Azure tokens or packet forwarding."}
