"""Deterministic IPv4 packet-path model; no actual network probing."""
from ipaddress import ip_network, ip_address
from fastapi import HTTPException

def fail(msg,status=422): raise HTTPException(status,msg)
def net(s):
    try:
        n=ip_network(s,strict=True)
        if n.version!=4: raise ValueError()
        return n
    except (TypeError,ValueError): fail("Enter an aligned IPv4 CIDR, e.g. 10.0.1.0/24.")
def addr(s):
    try:
        a=ip_address(s)
        if a.version!=4: raise ValueError()
        return a
    except (ValueError,TypeError): fail("Enter a valid IPv4 address.")
def get(ix,rid,kind):
    r=ix.get(rid) if isinstance(rid,str) else None
    if not r or r["kind"]!=kind: fail(f"Select a valid {kind}.")
    return r
def cfg(r): return r["config"]
def peer_connected(a,b,rows):
    return a==b or any(r["kind"]=="VNet Peering" and cfg(r).get("enabled",True) and {cfg(r).get("vnet_a"),cfg(r).get("vnet_b")}=={a,b} for r in rows)
def usable(a,n):
    return a in n and int(a)>=int(n.network_address)+4 and a!=n.broadcast_address
def selector(s):
    if s in ("Any","VirtualNetwork"): return s
    # A single address is accepted as /32.
    return str(net(s))
def checked_int(value,low,high,label):
    if isinstance(value,bool): fail(f"{label} must be an integer from {low} to {high}.")
    try:
        i=int(value)
        if isinstance(value,float) and i!=value: raise ValueError()
    except (TypeError,ValueError,OverflowError): fail(f"{label} must be an integer from {low} to {high}.")
    if not low<=i<=high: fail(f"{label} must be between {low} and {high}.")
    return i
def port_range(s):
    s=str(s)
    if s=="*":return 0,65535
    p=s.split("-")
    if len(p)>2: fail("Use a destination port or range, e.g. 443 or 8000-8080.")
    lo=checked_int(p[0],0,65535,"Port");hi=checked_int(p[-1],0,65535,"Port")
    if lo>hi:fail("Port range must be ascending.")
    return lo,hi
def choice(v,opts,label):
    if v not in opts:fail("Invalid "+label+".")
    return v
def list_objects(value,label):
    if not isinstance(value,list) or len(value)>100 or any(not isinstance(x,dict) for x in value):fail(f"{label} must be a list of up to 100 objects.")
    return value
def validate_rules(rules):
    out=[];seen=set();names=set()
    for rule in list_objects(rules,"Rules"):
        name=str(rule.get("name","")).strip()
        if not name or len(name)>80 or name.lower() in names:fail("Rule names must be unique and non-empty.")
        names.add(name.lower())
        pri=checked_int(rule.get("priority"),100,4096,"Priority")
        direction=choice(rule.get("direction"),("Inbound","Outbound"),"direction")
        if (direction,pri) in seen:fail("Rule priorities must be unique per direction.")
        seen.add((direction,pri))
        ports=str(rule.get("ports","*"));port_range(ports)
        out.append(dict(name=name,priority=pri,direction=direction,action=choice(rule.get("action"),("Allow","Deny"),"action"),protocol=choice(rule.get("protocol"),("Any","TCP","UDP","ICMP"),"protocol"),source=selector(rule.get("source","Any")),destination=selector(rule.get("destination","Any")),ports=ports))
    return sorted(out,key=lambda x:x["priority"])
def validate_routes(routes):
    out=[];seen=set();names=set()
    for route in list_objects(routes,"Routes"):
        name=str(route.get("name","")).strip();prefix=str(net(route.get("prefix")))
        if not name or len(name)>80 or name.lower() in names or prefix in seen:fail("Route names and destination prefixes must be unique.")
        names.add(name.lower());seen.add(prefix)
        hop=choice(route.get("next_hop"),("None","Internet","VirtualNetwork","VirtualAppliance"),"next hop")
        appliance=str(addr(route.get("appliance_ip"))) if hop=="VirtualAppliance" else None
        out.append(dict(name=name,prefix=prefix,next_hop=hop,appliance_ip=appliance))
    return out
def validate(r,rows):
    ix={x["id"]:x for x in rows};other=[x for x in rows if x["id"]!=r["id"]];k=r["kind"];c=cfg(r)
    if k=="Virtual Network":
        n=net(r["cidr"]);r["cidr"]=str(n)
        for p in other:
            if p["kind"]=="Subnet" and cfg(p).get("vnet_id")==r["id"] and not net(p["cidr"]).subnet_of(n): fail("Address space must contain every existing subnet.")
            if p["kind"]=="VNet Peering" and r["id"] in (cfg(p).get("vnet_a"),cfg(p).get("vnet_b")):
                remote=cfg(p)["vnet_b"] if cfg(p)["vnet_a"]==r["id"] else cfg(p)["vnet_a"]
                if n.overlaps(net(ix[remote]["cidr"])):fail("Address space overlaps a peered VNet.",409)
        # Azure can hold isolated overlapping VNets; peering is where overlap is blocked.
        r["config"]={}
    elif k=="Subnet":
        parent=get(ix,c.get("vnet_id"),"Virtual Network");n=net(r["cidr"])
        if not n.subnet_of(net(parent["cidr"])) or n.prefixlen>29:fail("Subnet must fit the VNet and have at least 8 addresses (/29 or larger).")
        if r["resource_group"]!=parent["resource_group"] or r["region"]!=parent["region"]:fail("Subnet inherits its VNet resource group and region.")
        for p in other:
            if p["kind"]=="Subnet" and cfg(p).get("vnet_id")==parent["id"]:
                if n.overlaps(net(p["cidr"])):fail("Subnet overlaps "+p["name"]+".",409)
            if p["kind"]=="Virtual Machine" and cfg(p).get("subnet_id")==r["id"] and not usable(addr(cfg(p)["ip"]),n):fail("Subnet change would exclude an assigned VM address.")
        for key,kind in [("nsg_id","Network Security Group"),("route_table_id","Route Table")]:
            if c.get(key):
                target=get(ix,c[key],kind)
                if target["region"]!=parent["region"]:fail(kind+" must be in the same simulated region.")
        r["cidr"]=str(n);r["config"]={key:c.get(key) or None for key in ("vnet_id","nsg_id","route_table_id")}
    elif k=="VNet Peering":
        a=get(ix,c.get("vnet_a"),"Virtual Network");b=get(ix,c.get("vnet_b"),"Virtual Network")
        if r["resource_group"]!=a["resource_group"] or r["region"]!=a["region"]:fail("Peering inherits its first VNet resource group and region.")
        if a["id"]==b["id"]:fail("Select two distinct virtual networks.")
        if net(a["cidr"]).overlaps(net(b["cidr"])):fail("Cannot peer networks with overlapping address spaces.",409)
        for p in other:
            if p["kind"]=="VNet Peering" and {cfg(p).get("vnet_a"),cfg(p).get("vnet_b")}=={a["id"],b["id"]}:fail("A peering between these networks already exists.",409)
        if not isinstance(c.get("enabled",True),bool):fail("Enabled must be true or false.")
        r["config"]={"vnet_a":a["id"],"vnet_b":b["id"],"enabled":c.get("enabled",True)}
    elif k=="Network Security Group":r["config"]={"rules":validate_rules(c.get("rules",[]))}
    elif k=="Route Table":r["config"]={"routes":validate_routes(c.get("routes",[]))}
    elif k=="Virtual Machine":
        status=choice(c.get("status","Running"),("Running","Stopped"),"VM status")
        sub=get(ix,c.get("subnet_id"),"Subnet");n=net(sub["cidr"])
        if sub["region"]!=r["region"]:fail("VM and subnet must be in the same simulated region.")
        used={cfg(p).get("ip") for p in other if p["kind"]=="Virtual Machine" and cfg(p).get("subnet_id")==sub["id"]}
        if c.get("ip"):
            a=addr(c["ip"])
            if not usable(a,n):fail("IP is outside the usable subnet range (first four and last addresses reserved).")
            if str(a) in used:fail("IP already assigned in this subnet.",409)
        else:
            a=next((x for i in range(4,min(n.num_addresses-1,4+len(used)+1)) if str(x:=n.network_address+i) not in used),None)
            if a is None:fail("Subnet has no available IP addresses.",409)
        nsg=c.get("nsg_id") or None
        if nsg and get(ix,nsg,"Network Security Group")["region"]!=sub["region"]:fail("VM NSG must be in the same region.")
        r["config"]={"subnet_id":sub["id"],"ip":str(a),"status":status,"nsg_id":nsg}
    elif k=="Storage Account":r["config"]={"sku":choice(c.get("sku","Standard_LRS"),("Standard_LRS","Standard_GRS","Standard_ZRS","Standard_RAGRS","Standard_GZRS","Standard_RAGZRS","Premium_LRS","Premium_ZRS"),"storage redundancy")}
    else:r["config"]={}
    if k not in ("Virtual Network","Subnet"):r["cidr"]=None
    return r
def match(selector,ip,virtual_ranges):
    return selector=="Any" or (any(ip in n for n in virtual_ranges) if selector=="VirtualNetwork" else ip in net(selector))
def security(nsg,direction,src,dst,proto,port,virtual_ranges):
    for rule in cfg(nsg).get("rules",[]):
        lo,hi=port_range(rule["ports"])
        if rule["direction"]==direction and rule["protocol"] in ("Any",proto) and match(rule["source"],src,virtual_ranges) and match(rule["destination"],dst,virtual_ranges) and (proto=="ICMP" or lo<=port<=hi):return rule["action"]=="Allow",f'{rule["name"]} (priority {rule["priority"]})'
    if all(any(ip in n for n in virtual_ranges) for ip in (src,dst)):return True,"Default AllowVNet (65000)"
    return False,"Default deny (modeled private traffic)"
def trace(rows,source,destination,protocol,port):
    ix={x["id"]:x for x in rows}
    a=get(ix,source,"Virtual Machine");b=get(ix,destination,"Virtual Machine")
    if a["id"]==b["id"]:fail("Select different source and destination VMs.")
    steps=[]
    def step(stage,passed,detail):steps.append(dict(stage=stage,passed=passed,detail=detail));return passed
    def done(ok):return {"reachable":ok,"steps":steps,"source":a["name"],"destination":b["name"],"protocol":protocol,"port":port}
    if not step("VM state",all(cfg(x).get("status")=="Running" and cfg(x).get("subnet_id") in ix for x in (a,b)),"Both endpoints must be running with a subnet assigned."):return done(False)
    sa=get(ix,cfg(a)["subnet_id"],"Subnet");sb=get(ix,cfg(b)["subnet_id"],"Subnet")
    va=get(ix,cfg(sa)["vnet_id"],"Virtual Network");vb=get(ix,cfg(sb)["vnet_id"],"Virtual Network")
    src=addr(cfg(a)["ip"]);dst=addr(cfg(b)["ip"])
    step("Endpoints",True,f"{a['name']} ({src}) → {b['name']} ({dst})")
    for direction,vm,sub,v in [("Outbound",a,sa,va),("Inbound",b,sb,vb)]:
        if direction=="Inbound":
            # Route selection between outbound and inbound rules.
            connected=peer_connected(va["id"],vb["id"],rows);system=[]
            for remote in rows:
                if remote["kind"]=="Virtual Network" and peer_connected(va["id"],remote["id"],rows):
                    system.append((net(remote["cidr"]),0,"VirtualNetwork" if remote["id"]==va["id"] else "Peering","system route"))
            system.append((net("0.0.0.0/0"),0,"Internet","system default"))
            rt=ix.get(cfg(sa).get("route_table_id"))
            routes=system+[(net(x["prefix"]),1,x["next_hop"],x["name"]) for x in cfg(rt).get("routes",[])] if rt else system
            prefix,_,hop,label=max((x for x in routes if dst in x[0]),key=lambda x:(x[0].prefixlen,x[1]))
            if not step("Effective route",hop in ("VirtualNetwork","Peering") and connected,f"{prefix} → {hop} ({label})"+(" — appliance forwarding is not modeled" if hop=="VirtualAppliance" else "")):return done(False)
        ranges=[net(x["cidr"]) for x in rows if x["kind"]=="Virtual Network" and peer_connected(v["id"],x["id"],rows)]
        # NIC first outbound, subnet first inbound.
        layers=[("NIC",vm),("Subnet",sub)] if direction=="Outbound" else [("Subnet",sub),("NIC",vm)]
        for layer,owner in layers:
            nsg=ix.get(cfg(owner).get("nsg_id"))
            if nsg:
                ok,rule=security(nsg,direction,src,dst,protocol,port,ranges)
                if not step(direction+" "+layer+" NSG",ok,nsg["name"]+": "+rule):return done(False)
            else:step(direction+" "+layer+" NSG",True,"No NSG associated.")
    step("Delivery",True,"Modeled one-way network policy permits this flow; no real port or OS firewall was tested.")
    return done(True)
