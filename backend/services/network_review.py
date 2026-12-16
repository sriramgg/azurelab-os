"""Read-only configuration/association report, distinct from a packet trace."""
from .network import net,peer_connected
def inspect_network(r,rows):
    ix={x["id"]:x for x in rows};c=r["config"];k=r["kind"]
    if k=="Virtual Machine":subnets=[ix[c["subnet_id"]]] if c.get("subnet_id") in ix else []
    elif k=="Subnet":subnets=[r]
    elif k=="Virtual Network":subnets=[x for x in rows if x["kind"]=="Subnet" and x["config"].get("vnet_id")==r["id"]]
    elif k=="Network Security Group":subnets=[x for x in rows if x["kind"]=="Subnet" and x["config"].get("nsg_id")==r["id"]]
    elif k=="Route Table":subnets=[x for x in rows if x["kind"]=="Subnet" and x["config"].get("route_table_id")==r["id"]]
    else:subnets=[]
    items=[]
    for subnet in subnets:
        sc=subnet["config"];vnet=ix.get(sc.get("vnet_id"))
        if not vnet:continue
        nsg=ix.get(sc.get("nsg_id"));route=ix.get(sc.get("route_table_id"))
        routes=[{"prefix":vnet["cidr"],"next_hop":"VirtualNetwork","source":"System"}]
        for peer in rows:
            if peer["kind"]=="Virtual Network" and peer["id"]!=vnet["id"] and peer_connected(vnet["id"],peer["id"],rows):
                routes.append({"prefix":peer["cidr"],"next_hop":"VNetPeering","source":"System"})
        routes.append({"prefix":"0.0.0.0/0","next_hop":"Internet","source":"System (illustrative; public traffic not modeled)"})
        if route:
            for entry in route["config"].get("routes",[]):
                routes=[old for old in routes if old["prefix"]!=entry["prefix"]]
                routes.append({"prefix":entry["prefix"],"next_hop":entry["next_hop"],"source":"User","name":entry["name"]})
        routes.sort(key=lambda z:net(z["prefix"]).prefixlen,reverse=True)
        nic_nsg=ix.get(c.get("nsg_id")) if k=="Virtual Machine" else None
        items.append({"subnet":subnet["name"],"cidr":subnet["cidr"],"vnet":vnet["name"],"subnet_nsg":nsg["name"] if nsg else None,"subnet_rules":nsg["config"].get("rules",[]) if nsg else [],"nic_nsg":nic_nsg["name"] if nic_nsg else None,"nic_rules":nic_nsg["config"].get("rules",[]) if nic_nsg else [],"route_table":route["name"] if route else None,"route_candidates":routes})
    nic_vms=[x["name"] for x in rows if x["kind"]=="Virtual Machine" and x["config"].get("nsg_id")==r["id"]] if k=="Network Security Group" else []
    return {"message":"Modeled network settings and route candidates","items":[{"key":x["subnet"],"value":x} for x in items],"nic_associations":nic_vms,"note":"System/peering prefixes plus user routes; defaults are illustrative. For the actual modeled path, use the connectivity test. This is not an Azure effective-route report."}
