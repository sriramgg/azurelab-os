"""Regression coverage for the advanced settings release."""
import unittest
from fastapi.testclient import TestClient
import test_portal
from backend.main import app
from backend import store
class AdvancedTests(unittest.TestCase):
    def setUp(self):
        with store.connect() as c:
            for t in ["objects","settings","resources","activity"]:c.execute("DELETE FROM "+t)
        self.c=TestClient(app,base_url="http://127.0.0.1")
        x=self.c.post("/api/labs/advanced");self.assertEqual(x.status_code,201,x.text);self.lab=x.json()
    def find(self,n):return next(x for x in self.c.get("/api/resources").json() if x["name"]==n)
    def edit(self,r,status=200,**changes):
        r["config"].update(changes);x=self.c.put("/api/resources/"+r["id"],json=r);self.assertEqual(x.status_code,status,x.text);return x.json()
    def action(self,rid,a,status=200,**d):
        x=self.c.post(f"/api/resources/{rid}/actions",json={"action":a,"data":d});self.assertEqual(x.status_code,status,x.text);return x.json()
    def trace(self,path,**d):return self.action(self.lab["front_door"],"route_test",path=path,**d)
    def test_advanced_paths(self):
        for path,expected in [("/server",True),("/app",False),("/aks",True),("/public-aks",True),("/storage",True),("/static",True),("/unknown",False)]:self.assertEqual(self.trace(path)["reachable"],expected,path)
        self.assertTrue(self.trace("/app",authenticated=True)["reachable"])
        self.assertIn("vm-web-advanced",[x["resource"] for x in self.trace("/server")["steps"]])
    def test_advanced_lab_duplicate(self):
        self.assertEqual(self.c.post("/api/labs/advanced").status_code,409)
    def test_review_nonmutating(self):
        before=len(self.c.get("/api/resources").json())
        draft={"name":"review-test","kind":"Virtual Network","resource_group":"lab-advanced","region":"local","cidr":"10.99.0.0/16","config":{}}
        r=self.c.post("/api/review-resource",json={"resource":draft});self.assertEqual(r.status_code,200,r.text);self.assertTrue(r.json()["valid"])
        self.assertEqual(len(self.c.get("/api/resources").json()),before)
        draft["cidr"]="10.99.1.9/16";self.assertEqual(self.c.post("/api/review-resource",json={"resource":draft}).status_code,422)
    def test_invalid_named_references(self):
        fd=self.find("afd-advanced");routes=fd["config"]["routing_rules"];routes[0]["group"]="not-existing"
        self.edit(fd,422,routing_rules=routes)
        gw=self.find("agw-advanced");rules=gw["config"]["routing_rules"];rules[0]["listener"]="not-existing";self.edit(gw,422,routing_rules=rules)
    def test_invalid_duplicates_and_probe_samples(self):
        fd=self.find("afd-advanced");groups=fd["config"]["origin_groups"];groups[0]["success_samples"]=5;groups[0]["sample_size"]=4
        self.edit(fd,422,origin_groups=groups)
        fd=self.find("afd-advanced");routes=fd["config"]["routing_rules"];routes[1]["priority"]=routes[0]["priority"];self.edit(fd,422,routing_rules=routes)
    def test_private_link_tier_and_approval(self):
        self.edit(self.find("afd-advanced"),422,sku="Standard")
        fd=self.find("afd-advanced");origins=fd["config"]["origins"];next(x for x in origins if x["name"]=="aks-origin")["private_approval"]="Pending";self.edit(fd,origins=origins)
        self.assertFalse(self.trace("/aks")["reachable"]);self.assertTrue(self.trace("/public-aks")["reachable"])
    def test_gateway_probe_and_listener(self):
        gw=self.find("agw-advanced");probe=gw["config"]["probes"];probe[0]["outcome"]="Unhealthy";self.edit(gw,probes=probe)
        self.assertFalse(self.trace("/server")["reachable"])
        gw=self.find("agw-advanced");probe=gw["config"]["probes"];probe[0]["outcome"]="Healthy";listeners=gw["config"]["listeners"];listeners[0]["port"]=444;self.edit(gw,probes=probe,listeners=listeners)
        self.assertFalse(self.trace("/server")["reachable"])
    def test_origin_failover_and_nested_dependency(self):
        fd=self.find("afd-advanced");origins=fd["config"]["origins"];static=self.find("swa-advanced")
        origins.append({"name":"backup-server","group":"server-group","target":static["id"],"priority":2});self.edit(fd,origins=origins)
        self.edit(self.find("agw-advanced"),health="Unhealthy")
        x=self.trace("/server");self.assertTrue(x["reachable"]);self.assertIn("swa-advanced",[z["resource"] for z in x["steps"]])
        self.assertEqual(self.c.delete("/api/resources/"+static["id"]).status_code,409)
    def test_access_restrictions(self):
        a=self.find("app-advanced")
        self.edit(a,auth_required=False,access_rules=[{"name":"denied","priority":100,"action":"Deny","cidr":"198.51.100.0/24"},{"name":"allow","priority":200,"action":"Allow","cidr":"0.0.0.0/0"}])
        self.assertFalse(self.trace("/app")["reachable"]);self.assertTrue(self.trace("/app",source_ip="203.0.113.10")["reachable"])
        self.edit(self.find("app-advanced"),public_access=False)
        self.assertFalse(self.trace("/app",source_ip="203.0.113.10")["reachable"])
    def test_static_and_aks_settings(self):
        self.action(self.find("swa-advanced")["id"],"static_deploy",revision="v2")
        self.assertEqual(len(self.action(self.find("swa-advanced")["id"],"static_history")["items"]),1)
        self.edit(self.find("stadvanced"),static_website=False);self.assertFalse(self.trace("/storage")["reachable"])
        self.edit(self.find("aks-public-advanced"),ingress="Private");self.assertFalse(self.trace("/public-aks")["reachable"])
        self.edit(self.find("aks-advanced"),422,dns_ip="10.0.0.10")
        self.edit(self.find("aks-advanced"),422,workload_identity=True,oidc=False)
    def test_advanced_validation(self):
        self.edit(self.find("vm-web-advanced"),422,data_disks=[{"name":"a","lun":0},{"name":"b","lun":0}])
        self.edit(self.find("vnet-advanced"),422,dns_mode="Custom",dns_servers="bad.ip")
        self.edit(self.find("stadvanced"),422,point_in_time_restore=True,change_feed=False)
        self.edit(self.find("app-advanced"),422,slots=[{"name":"s1","traffic_percent":60},{"name":"s2","traffic_percent":60}])
    def test_network_settings_report(self):
        x=self.action(self.find("vm-web-advanced")["id"],"effective_network")
        self.assertEqual(x["items"][0]["value"]["vnet"],"vnet-advanced");self.assertIn("10.60.0.0/16",[r["prefix"] for r in x["items"][0]["value"]["route_candidates"]])
    def test_pipeline_advanced_checks(self):
        r=self.c.post("/api/labs/platform");self.assertEqual(r.status_code,201,r.text)
        p=self.find("ci-cd-platform")
        self.edit(p,test_outcome="Fail");self.assertEqual(self.action(p["id"],"pipeline_run")["run"]["state"],"Failed")
        p=self.find("ci-cd-platform");self.edit(p,test_outcome="Pass",branch_outcome="Blocked");self.assertEqual(self.action(p["id"],"pipeline_run")["run"]["state"],"Failed")
        p=self.find("ci-cd-platform");self.edit(p,branch_outcome="Allowed",deployment_outcome="Unhealthy")
        run=self.action(p["id"],"pipeline_run")["run"];self.assertEqual(run["state"],"Awaiting approval")
        self.assertEqual(self.action(p["id"],"pipeline_approve",run_id=run["id"])["run"]["state"],"Failed")
