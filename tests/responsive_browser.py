"""Optional real Chromium layout test, independent of the simulator's unit tests.

Install with: python -m pip install playwright
              python -m playwright install chromium
Run against a temporary seeded API: python tests/responsive_browser.py
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8798"
SIZES = [(1920,1080),(1366,768),(1280,720),(1024,600),
         (900,650),(768,1024),(390,844),(320,568)]
PAGES = ["overview","services","resources","activity","topology","connectivity",
         "labs","platform-labs","advanced-labs","settings","cost"]


def request(path, post=False):
    return urllib.request.urlopen(urllib.request.Request(
        BASE + path, data=b"{}" if post else None,
        headers={"Content-Type":"application/json"}), timeout=10)


def check_fit(page, label):
    result = page.evaluate("""() => {
        const root = document.documentElement, main = document.querySelector('#main');
        const modal = document.querySelector('#modal'), foot = document.querySelector('.modalfoot');
        const issues = [];
        if (root.scrollWidth > root.clientWidth + 2) issues.push('document horizontal overflow');
        if (main.scrollWidth > main.clientWidth + 2) issues.push('main horizontal overflow');
        if (modal.open) {
            const box = modal.getBoundingClientRect(), f = foot.getBoundingClientRect();
            if (box.left < -1 || box.right > innerWidth+1 || box.top < -1 || box.bottom > innerHeight+1)
                issues.push('dialog outside viewport');
            if (f.bottom > innerHeight+1 || f.right > innerWidth+1 || f.top < box.top)
                issues.push('dialog footer outside viewport');
            const body = document.querySelector('.modalbody');
            if (body.scrollWidth > body.clientWidth + 2) issues.push('dialog body horizontal overflow');
        }
        return issues;
    }""")
    assert not result, f"{label}: {result}"


def run():
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, "AZURELAB_DB": str(Path(tmp)/"test.db")}
        env.pop("AZURELAB_PASSWORD", None)
        env.pop("AZURELAB_ENABLE_DOCKER", None)
        with subprocess.Popen([sys.executable,"-m","uvicorn","backend.main:app",
                "--host","127.0.0.1","--port","8798"],cwd=ROOT,env=env,
                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) as server:
            try:
                for _ in range(100):
                    try:
                        with request("/api/session"): break
                    except OSError: time.sleep(.1)
                else: raise RuntimeError("Test server did not start")
                for suffix in ("hub-spoke","platform","advanced"):
                    with request("/api/labs/"+suffix,True): pass
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    try:
                        for width,height in SIZES:
                            page = browser.new_page(viewport={"width":width,"height":height})
                            page.goto(BASE)
                            page.wait_for_function("Object.keys(catalog).length >= 40 && resources.length > 0")
                            assert page.locator("html").get_attribute("data-theme") == "light"
                            assert page.get_by_text("Local learning workspace", exact=True).is_visible()
                            page.locator("#globalSearch").fill("Front Door")
                            assert page.get_by_role("heading", name="Search results").is_visible()
                            assert page.locator(".servicecard").filter(has=page.get_by_text("Front Door", exact=True)).count() >= 1
                            check_fit(page,f"{width}x{height} global search")
                            page.evaluate("navigate('services')")
                            page.locator("#serviceFilter").fill("Front Door")
                            assert page.locator(".servicecard").filter(has=page.get_by_text("Front Door", exact=True)).count() == 1
                            check_fit(page,f"{width}x{height} service filter")
                            page.locator("#serviceFilter").fill("")
                            page.locator(".categorystrip").get_by_role("button", name="Networking", exact=True).click()
                            assert page.locator(".servicecard").filter(has=page.get_by_text("Virtual Machine", exact=True)).count() == 0
                            check_fit(page,f"{width}x{height} filtered category")
                            page.evaluate("navigate('overview')")
                            page.locator("#theme").click()
                            assert page.locator("html").get_attribute("data-theme") == "dark"
                            check_fit(page,f"{width}x{height} dark theme")
                            page.locator("#theme").click()

                            for route in PAGES + page.evaluate("Object.keys(catalog)"):
                                page.evaluate("(p)=>navigate(p)",route)
                                check_fit(page,f"{width}x{height} {route}")
                            for kind in ("Virtual Machine","Network Security Group","Front Door","Application Gateway","AKS Cluster"):
                                page.evaluate("(k)=>modal(k)",kind)
                                for step in page.evaluate("stepsFor(draft.kind)"):
                                    page.evaluate("(s)=>{wizardStep=s;formRenderWizard()}",step)
                                    check_fit(page,f"{width}x{height} {kind}/{step}")
                                page.locator("#closeModal").click()
                            res = page.evaluate("resources.find(r=>r.kind==='Front Door').id")
                            page.evaluate("(id)=>openDetail(id)",res)
                            for tab in page.evaluate("stepsFor(byId(selectedResource).kind).filter(s=>s!=='Review + validate')"):
                                page.evaluate("(s)=>{detailTab=s;render()}",tab)
                                check_fit(page,f"{width}x{height} detail/{tab}")
                            page.locator("#menuBtn").click()
                            if width <= 900:
                                assert page.locator("#sidebar").is_visible()
                                page.keyboard.press("Escape")
                                assert not page.locator("#sidebar").is_visible()
                            else:
                                assert not page.locator("#sidebar").is_visible()
                                page.locator("#menuBtn").click()
                                assert page.locator("#sidebar").is_visible()
                            page.close()
                            print(f"PASS: {width}x{height}")
                    finally: browser.close()
            finally: server.terminate()


if __name__ == "__main__":
    run()
