"""Run: python -m unittest discover -s tests -v"""
import os,tempfile,unittest,sqlite3
from pathlib import Path
from fastapi.testclient import TestClient
TMP=tempfile.TemporaryDirectory()
os.environ["AZURELAB_DB"]=str(Path(TMP.name)/"tests.db")
from backend.main import app
from backend import store

class PortalTests(unittest.TestCase):
    def setUp(self):
        with store.connect() as c:
            c.execute("DELETE FROM resources");c.execute("DELETE FROM activity")
        self.client=TestClient(app,base_url="http://127.0.0.1")
        self.group()
    def group(self,n="rg"):
        return self.create("Resource Group",n,resource_group=n)
    def create(self,kind,name,cidr=None,resource_group="rg",status=201,**config):
        r=self.client.post("/api/resources",json=dict(kind=kind,name=name,cidr=cidr,resource_group=resource_group,config=config))
        self.assertEqual(r.status_code,status,r.text)
        return r.json()
    def edit(self,r,status=200,**changes):
        r=dict(r,**changes)
        x=self.client.put("/api/resources/"+r["id"],json=r)
        self.assertEqual(x.status_code,status,x.text)
        return x.json()
    def delete(self,r,status=200):
        x=self.client.delete("/api/resources/"+r["id"]);self.assertEqual(x.status_code,status,x.text)
    def flow(self,a,b,port=443):
        x=self.client.post("/api/connectivity",json=dict(source=a["id"],destination=b["id"],port=port))
        self.assertEqual(x.status_code,200,x.text);return x.json()
    def topology(self):
        a=self.create("Virtual Network","a","10.0.0.0/16")
        b=self.create("Virtual Network","b","10.1.0.0/16")
        sa=self.create("Subnet","a-sub","10.0.1.0/24",vnet_id=a["id"])
        sb=self.create("Subnet","b-sub","10.1.1.0/24",vnet_id=b["id"])
        av=self.create("Virtual Machine","vm-a",subnet_id=sa["id"])
        bv=self.create("Virtual Machine","vm-b",subnet_id=sb["id"])
        p=self.create("VNet Peering","ab",vnet_a=a["id"],vnet_b=b["id"])
        return a,b,sa,sb,av,bv,p
    def test_health_assets(self):
        self.assertEqual(self.client.get("/").status_code,200)
        self.assertEqual(self.client.get("/assets/app.js").status_code,200)
        self.assertEqual(self.client.get("/api/health").json()["status"],"ok")
        self.assertEqual(self.client.get("/api/health",headers={"Host":"not-local.example"}).status_code,400)
    def test_group_parent_and_duplicate(self):
        self.create("Virtual Network","orphan","10.0.0.0/16",resource_group="missing",status=422)
        self.create("Resource Group","RG",resource_group="RG",status=409)
        self.create("Virtual Network","a","10.0.0.0/16")
        self.delete(next(x for x in self.client.get("/api/resources").json() if x["kind"]=="Resource Group"),409)
    def test_isolated_overlap_allowed_peering_conflict(self):
        a=self.create("Virtual Network","a","10.0.0.0/16")
        b=self.create("Virtual Network","b","10.0.0.0/24")
        self.create("VNet Peering","ab",status=409,vnet_a=a["id"],vnet_b=b["id"])
    def test_bad_cidr_subnet_overlap_and_bounds(self):
        self.create("Virtual Network","bad","10.0.1.3/24",status=422)
        v=self.create("Virtual Network","v","10.0.0.0/16")
        s=self.create("Subnet","s","10.0.0.0/24",vnet_id=v["id"])
        self.create("Subnet","outside","10.1.0.0/24",vnet_id=v["id"],status=422)
        self.create("Subnet","overlap","10.0.0.0/25",vnet_id=v["id"],status=409)
        self.create("Subnet","tiny","10.0.1.0/30",vnet_id=v["id"],status=422)
        self.edit(v,status=422,cidr="10.1.0.0/16")
        self.delete(v,409)
    def test_vm_reserved_and_duplicate_ip(self):
        v=self.create("Virtual Network","v","10.0.0.0/16")
        s=self.create("Subnet","s","10.0.0.0/29",vnet_id=v["id"])
        self.create("Virtual Machine","reserved",subnet_id=s["id"],ip="10.0.0.3",status=422)
        self.create("Virtual Machine","last",subnet_id=s["id"],ip="10.0.0.7",status=422)
        a=self.create("Virtual Machine","a",subnet_id=s["id"])
        self.assertEqual(a["config"]["ip"],"10.0.0.4")
        self.create("Virtual Machine","dupe",subnet_id=s["id"],ip="10.0.0.4",status=409)
        for n in ["b","c"]:self.create("Virtual Machine",n,subnet_id=s["id"])
        self.create("Virtual Machine","full",subnet_id=s["id"],status=409)
    def test_peer_state_and_vm_state(self):
        a,b,sa,sb,av,bv,p=self.topology()
        self.assertTrue(self.flow(av,bv)["reachable"])
        self.edit(p,config=dict(p["config"],enabled=False))
        self.assertFalse(self.flow(av,bv)["reachable"])
        self.edit(p,config=dict(p["config"],enabled=True))
        self.edit(bv,config=dict(bv["config"],status="Stopped"))
        self.assertEqual(self.flow(av,bv)["steps"][-1]["stage"],"VM state")
    def test_nsg_priority_port_and_nic(self):
        a,b,sa,sb,av,bv,p=self.topology()
        rules=[dict(name="allow-web",priority=200,direction="Inbound",action="Allow",protocol="TCP",source="Any",destination="Any",ports="400-450"),
               dict(name="deny-443",priority=100,direction="Inbound",action="Deny",protocol="TCP",source="10.0.0.0/16",destination="Any",ports="443")]
        nsg=self.create("Network Security Group","nsg",rules=rules)
        self.edit(bv,config=dict(bv["config"],nsg_id=nsg["id"]))
        self.assertFalse(self.flow(av,bv)["reachable"])
        self.assertIn("deny-443",self.flow(av,bv)["steps"][-1]["detail"])
        self.assertTrue(self.flow(av,bv,444)["reachable"])
        self.delete(nsg,409)
        self.create("Network Security Group","bad",rules=[rules[0],dict(rules[0],name="dup")],status=422)
    def test_route_longest_prefix_and_same_prefix_udr_priority(self):
        a,b,sa,sb,av,bv,p=self.topology()
        rt=self.create("Route Table","rt",routes=[dict(name="default-drop",prefix="0.0.0.0/0",next_hop="None")])
        self.edit(sa,config=dict(sa["config"],route_table_id=rt["id"]))
        self.assertTrue(self.flow(av,bv)["reachable"])
        rt=self.edit(rt,config={"routes":[dict(name="same-prefix",prefix="10.1.0.0/16",next_hop="None")]})
        result=self.flow(av,bv)
        self.assertFalse(result["reachable"]);self.assertIn("same-prefix",result["steps"][-1]["detail"])
        self.edit(rt,config={"routes":[dict(name="same-prefix",prefix="10.1.0.0/16",next_hop="None"),dict(name="specific",prefix="10.1.1.0/24",next_hop="VirtualNetwork")]})
        self.assertTrue(self.flow(av,bv)["reachable"])
    def test_lab(self):
        r=self.client.post("/api/labs/hub-spoke");self.assertEqual(r.status_code,201)
        for case in r.json()["cases"]:
            result=self.client.post("/api/connectivity",json=case).json()
            self.assertEqual(result["reachable"],case["expected"])
        self.assertEqual(result["steps"][-1]["stage"],"Effective route")
        self.assertEqual(self.client.post("/api/labs/hub-spoke").status_code,409)
    def test_migrates_legacy_database(self):
        old=store.DB
        try:
            store.DB=Path(TMP.name)/"legacy.db"
            with sqlite3.connect(store.DB) as c:
                c.execute("CREATE TABLE resources (id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,resource_group TEXT NOT NULL,region TEXT NOT NULL,mode TEXT NOT NULL,cidr TEXT,created_at TEXT NOT NULL)")
                c.execute("INSERT INTO resources VALUES ('old-id','legacy-vnet','Virtual Network','legacy-rg','local','simulated','10.10.0.0/16','2026-01-01')")
            store.init()
            with store.connect() as c:rows=store.all_rows(c)
            self.assertTrue(any(x["id"]=="old-id" and x["config"]=={} for x in rows))
            self.assertTrue(any(x["kind"]=="Resource Group" and x["name"]=="legacy-rg" for x in rows))
            store.init()
        finally:store.DB=old
if __name__=="__main__":unittest.main()
