"""SQLite persistence and additive upgrade from Milestone 1."""
import os, sqlite3, json, uuid
from contextlib import contextmanager
from pathlib import Path
from datetime import datetime, timezone
ROOT=Path(__file__).resolve().parent.parent
DB=Path(os.getenv("AZURELAB_DB", str(ROOT/"azurelab.db")))
def now(): return datetime.now(timezone.utc).isoformat()
def uid(): return str(uuid.uuid4())
@contextmanager
def connect():
    c=sqlite3.connect(DB, timeout=10)
    c.row_factory=sqlite3.Row
    try:
        with c: yield c
    finally: c.close()
def init():
    DB.parent.mkdir(parents=True,exist_ok=True)
    with connect() as c:
        c.execute("CREATE TABLE IF NOT EXISTS resources (id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,resource_group TEXT NOT NULL,region TEXT NOT NULL,mode TEXT NOT NULL,cidr TEXT,created_at TEXT NOT NULL,config TEXT NOT NULL DEFAULT '{}')")
        if "config" not in [x["name"] for x in c.execute("PRAGMA table_info(resources)")]:
            c.execute("ALTER TABLE resources ADD COLUMN config TEXT NOT NULL DEFAULT '{}'")
        c.execute("CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY,message TEXT NOT NULL,created_at TEXT NOT NULL)")
        # Recover explicit parents from older label-only records.
        for r in c.execute("SELECT * FROM resources WHERE kind='Resource Group'").fetchall():
            c.execute("UPDATE resources SET resource_group=name WHERE id=?",(r["id"],))
        groups={r["name"].lower():r["name"] for r in c.execute("SELECT name FROM resources WHERE kind='Resource Group'")}
        for r in c.execute("SELECT DISTINCT resource_group FROM resources WHERE kind!='Resource Group'").fetchall():
            name=r["resource_group"]
            if name.lower() not in groups:
                groups[name.lower()]=name
                c.execute("INSERT INTO resources VALUES (?,?,?,?,?,?,?,?,?)",(uid(),name,"Resource Group",name,"local","simulated",None,now(),"{}"))
            elif groups[name.lower()]!=name:
                c.execute("UPDATE resources SET resource_group=? WHERE resource_group=? AND kind!='Resource Group'",(groups[name.lower()],name))
def unpack(r):
    d=dict(r);d["config"]=json.loads(d["config"]);return d
def all_rows(c):
    return [unpack(r) for r in c.execute("SELECT * FROM resources ORDER BY created_at DESC,id")]
def event(c,msg):
    c.execute("INSERT INTO activity VALUES (?,?,?)",(uid(),msg,now()))
def write(c,r):
    c.execute("INSERT INTO resources VALUES (?,?,?,?,?,?,?,?,?)",(r["id"],r["name"],r["kind"],r["resource_group"],r["region"],r["mode"],r["cidr"],r["created_at"],json.dumps(r["config"])))
