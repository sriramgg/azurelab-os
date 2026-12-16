"""Optional single-user local portal authentication. Learning RBAC is separate."""
import os,secrets,hmac,time
from fastapi import Request
from fastapi.responses import JSONResponse
PASSWORD=os.getenv("AZURELAB_PASSWORD","")
sessions={}
attempts={}
def login_enabled():return bool(PASSWORD)
def valid(request):
    token=request.cookies.get("azurelab_session","")
    return bool(token and sessions.get(token,0)>time.time())
def authenticate(request,password):
    if not PASSWORD:return JSONResponse({"authenticated":True,"enabled":False})
    key=request.client.host if request.client else "local"
    t=time.time();recent=[x for x in attempts.get(key,[]) if t-x<60]
    if len(recent)>=10:return JSONResponse({"detail":"Too many attempts; wait one minute."},429)
    if not isinstance(password,str) or not hmac.compare_digest(password.encode(),PASSWORD.encode()):
        attempts[key]=recent+[t];return JSONResponse({"detail":"Incorrect password."},401)
    attempts.pop(key,None)
    for old,expiry in list(sessions.items()):
        if expiry<t:sessions.pop(old)
    token=secrets.token_urlsafe(32);sessions[token]=t+28800
    response=JSONResponse({"authenticated":True,"enabled":True})
    response.set_cookie("azurelab_session",token,httponly=True,samesite="strict",max_age=28800)
    return response
def logout(request):
    sessions.pop(request.cookies.get("azurelab_session"),None)
    response=JSONResponse({"authenticated":False});response.delete_cookie("azurelab_session");return response
async def guard(request,call_next):
    # Same-origin mutations only; non-browser localhost clients can omit Origin.
    if request.method not in ("GET","HEAD","OPTIONS"):
        origin=request.headers.get("origin")
        permitted={"http://"+request.headers.get("host","")}
        if origin and origin not in permitted:return JSONResponse({"detail":"Cross-origin mutation refused."},403)
    path=request.url.path
    if PASSWORD and path.startswith("/api/") and path not in ("/api/session","/api/login","/api/health") and not valid(request):
        return JSONResponse({"detail":"Local login required."},401)
    return await call_next(request)
