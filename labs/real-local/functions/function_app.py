"""Optional actual Azure Functions Core Tools HTTP trigger; run on loopback."""
import azure.functions as func
app=func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)
@app.route(route="hello",methods=["GET"])
def hello(req:func.HttpRequest)->func.HttpResponse:
    name=(req.params.get("name") or "learner")[:80]
    return func.HttpResponse(f"Hello, {name}! AzureLab local HTTP trigger.")
