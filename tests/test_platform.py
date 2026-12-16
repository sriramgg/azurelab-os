import unittest,os
from unittest.mock import patch
from fastapi.testclient import TestClient
import test_portal
from backend.main import app
from backend import store,security
from backend.services import runtime
from backend.services.catalog import CAT

class PlatformTests(unittest.TestCase):
    def setUp(self):
        with store.connect() as c:
            for t in ["objects","settings","resources","activity"]:c.execute("DELETE FROM "+t)
        self.c=TestClient(app,base_url="http://127.0.0.1")
        r=self.c.post("/api/labs/platform");self.assertEqual(r.status_code,201,r.text);self.lab=r.json()
    def action(self,id,action,status=200,**data):
        x=self.c.post(f"/api/resources/{id}/actions",json={"action":action,"data":data})
        self.assertEqual(x.status_code,status,x.text);return x.json()
    def find(self,name):return next(x for x in self.c.get("/api/resources").json() if x["name"]==name)
    def edit(self,r,**changes):
        r["config"].update(changes)
        x=self.c.put("/api/resources/"+r["id"],json=r);self.assertEqual(x.status_code,200,x.text);return x.json()
    def test_catalog_and_services(self):
        cat=self.c.get("/api/catalog").json();self.assertGreaterEqual(len(cat),39);self.assertEqual(len(set(cat)),len(cat))
        for resource in self.c.get("/api/resources").json():self.assertIn(resource["kind"],cat)
        self.assertEqual(self.c.post("/api/labs/platform").status_code,409)
    def test_edge_path_and_failover(self):
        fd=self.lab["front_door"]
        r=self.action(fd,"route_test");self.assertTrue(r["reachable"]);self.assertIn("app-primary",[x["resource"] for x in r["steps"]])
        r=self.action(fd,"route_test",category="SQL injection");self.assertFalse(r["reachable"])
        gateway=self.find("agw-platform");self.edit(gateway,health="Unhealthy")
        r=self.action(fd,"route_test");self.assertTrue(r["reachable"]);self.assertIn("app-secondary",[x["resource"] for x in r["steps"]])
    def test_gate_and_scan(self):
        pipeline=self.lab["pipeline"]
        run=self.action(pipeline,"pipeline_run")["run"];self.assertEqual(run["state"],"Awaiting approval")
        run=self.action(pipeline,"pipeline_approve",run_id=run["id"])["run"];self.assertEqual(run["state"],"Succeeded")
        self.action(pipeline,"pipeline_approve",409,run_id=run["id"])
        self.edit(self.find("ci-cd-platform"),scan_scenario="High severity finding")
        self.assertEqual(self.action(pipeline,"pipeline_run")["run"]["state"],"Failed")
        self.assertGreaterEqual(len(self.action(pipeline,"pipeline_history")["items"]),2)
        self.assertIn("stage: Deploy",self.action(pipeline,"pipeline_yaml")["code"])
    def test_rbac(self):
        u=self.lab["user"];app_id=self.lab["app"]
        self.assertTrue(self.action(u,"identity_test",target=app_id,operation="Read")["allowed"])
        self.assertFalse(self.action(u,"identity_test",target=app_id,operation="Write")["allowed"])
        self.edit(self.find("learner"),enabled=False)
        self.assertFalse(self.action(u,"identity_test",target=app_id,operation="Read")["allowed"])
    def test_storage_function_k8s(self):
        s=self.lab["storage"];self.action(s,"storage_put",family="Blob",key="x",value="hello")
        self.assertEqual(self.action(s,"storage_list",family="Blob")["items"][0]["value"],"hello")
        self.action(s,"storage_delete",family="Blob",key="x");self.assertEqual(self.action(s,"storage_list",family="Blob")["items"],[])
        self.edit(self.find("func-platform"),handler="Sum comma-separated numbers")
        self.assertEqual(self.action(self.lab["function"],"function_invoke",payload="1,2,3")["output"],6)
        aks=self.lab["aks"]
        self.assertEqual(self.action(aks,"aks_deploy",key="web",replicas=2)["deployment"]["ready"],2)
        self.assertEqual(self.action(aks,"aks_scale",key="web",replicas=3)["deployment"]["ready"],3)
    def test_backup_alert_policy_cost(self):
        v=self.lab["vault"];self.action(v,"dr_test",409)
        self.action(v,"backup_create")
        self.assertTrue(self.action(v,"dr_test",age_minutes=30,recovery_minutes=45)["passed"])
        self.assertFalse(self.action(v,"dr_test",age_minutes=120,recovery_minutes=45)["passed"])
        self.assertIn("fired",self.action(self.lab["alert"],"alert_evaluate"))
        self.assertGreater(self.action(self.find("policy-tags")["id"],"policy_check")["total"],0)
        self.assertGreater(self.c.get("/api/cost").json()["total"],0)
        self.assertEqual(self.c.put("/api/workspace",json={"subscription":"Mine","tenant":"Lab","region":"local","budget":25}).status_code,200)
        self.assertEqual(self.c.get("/api/cost").json()["budget"],25)
    def test_iac_and_dependency_locks(self):
        t=self.find("tf-platform")["id"];self.action(t,"terraform_apply",409,confirm=True)
        self.action(t,"terraform_plan");self.action(t,"terraform_apply",422,confirm=False)
        self.action(t,"terraform_apply",confirm=True);self.assertIn("terraform_data",self.action(t,"terraform_export")["code"])
        self.assertIn("connection: local",self.action(self.find("ansible-platform")["id"],"ansible_export")["code"])
        r=self.find("app-primary");self.action(r["id"],"set_lock",lock="ReadOnly")
        self.assertEqual(self.c.put("/api/resources/"+r["id"],json=r).status_code,409)
        self.action(r["id"],"vm_state",409,state="Stopped")
        self.action(r["id"],"set_lock",lock="None")
        self.assertEqual(self.c.delete("/api/resources/"+r["id"]).status_code,409)
    def test_required_refs_and_numeric_validation(self):
        r=self.c.post("/api/resources",json={"name":"bad","kind":"App Service","resource_group":"lab-platform","config":{}});self.assertEqual(r.status_code,422)
        a=self.find("aks-platform");a["config"]["max_nodes"]=0;self.assertEqual(self.c.put("/api/resources/"+a["id"],json=a).status_code,422)
        a=self.find("agw-platform");a["config"]["backends"]=[a["id"]];self.assertEqual(self.c.put("/api/resources/"+a["id"],json=a).status_code,422)
    def test_dns_and_inventory(self):
        def make(k,n,config={}):
            x=self.c.post("/api/resources",json={"name":n,"kind":k,"resource_group":"lab-platform","config":config});self.assertEqual(x.status_code,201,x.text);return x.json()["id"]
        dns=make("DNS Zone","dns");self.action(dns,"dns_set",key="www",value="192.0.2.20");self.assertEqual(self.action(dns,"dns_resolve",key="www")["record"]["value"],"192.0.2.20")
        reg=make("Container Registry","acr");self.action(reg,"image_push",key="web:1",value="dummy");self.assertEqual(len(self.action(reg,"image_list")["items"]),1)
        kv=make("Key Vault","kv");self.action(kv,"secret_register",key="dummy",value="must-not-store");self.assertNotIn("must-not-store",str(self.action(kv,"secret_list")))
        db=make("SQL Database","db");self.action(db,"sql_insert",key="x",value="record");self.assertEqual(len(self.action(db,"sql_list")["items"]),1)
    def test_optional_login_and_origin_guard(self):
        with patch.object(security,"PASSWORD","test-password"):
            self.assertEqual(self.c.get("/api/catalog").status_code,401)
            self.assertEqual(self.c.post("/api/login",json={"password":"test-password"}).status_code,200)
            self.assertEqual(self.c.get("/api/catalog").status_code,200)
            self.assertEqual(self.c.post("/api/labs/platform",headers={"Origin":"http://wrong.example"}).status_code,403)
            self.c.post("/api/logout");self.assertEqual(self.c.get("/api/catalog").status_code,401)
    def test_docker_opt_in_and_command_safety(self):
        self.action(self.lab["app"],"local_start",403,confirm=True)
        r=self.find("app-primary")
        with patch.object(runtime,"preflight"),patch.object(runtime,"inspect",side_effect=[None,{"state":"running"}]),patch.object(runtime,"run") as run:
            out=runtime.action(r,"local_start",True);self.assertEqual(out["state"],"running")
            args=run.call_args.args[0];self.assertIn("--pull=never",args);self.assertIn("127.0.0.1::8080",args);self.assertEqual(args[-1],"nginxinc/nginx-unprivileged:stable-alpine")
        with patch.object(runtime,"preflight"),patch.object(runtime,"inspect",return_value=None),patch.object(runtime,"run") as run:
            with self.assertRaises(Exception):runtime.action(r,"local_start",False)
            run.assert_not_called()
if __name__=="__main__":unittest.main()
