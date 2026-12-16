"""Advanced settings. Each field is categorized and documents its learning effect."""
def augment(cat):
    from .catalog import f,opt,ref,refs,num,flag,txt,svc
    from .catalog import BACKEND
    targets=BACKEND+"|Static Web App"
    def add(k,section,fields,active=False):
        for x in fields:
            x["section"]=section
            x["behavior"]="Modeled behavior" if active else "Configuration practice"
            cat[k]["fields"].append(x)
    def place(k,section,keys,active=False):
        for x in cat[k]["fields"]:
            if x["key"] in keys.split():
                x["section"]=section;x["behavior"]="Modeled behavior" if active else "Configuration practice"
    def rec(k,l,fields,help=""):
        return f(k,l,"records",[],fields=fields,help=help)
    def name(label="Name"):return txt("name",label,"",required=True,help="Unique name within this configuration list.")
    def field(k,l,d="",**kwargs):return txt(k,l,d,**kwargs)
    cat["Static Web App"]=svc("Compute","Configure static website hosting, routing and access simulation.",[
        opt("sku","Hosting plan",["Free","Standard"]),txt("hostname","Training domain","static.lab.example"),
        opt("source","Deployment source",["GitHub","Azure DevOps","Manual training artifact"]),
        txt("branch","Production branch","main"),txt("app_location","App location","/"),txt("api_location","API location",""),
        txt("output_location","Output location","dist"),txt("index_document","Index document","index.html"),
        txt("fallback","Navigation fallback","/index.html"),flag("public_access","Public network access",True),
        flag("https_only","HTTPS only",True),opt("auth_provider","Authentication provider",["None","Microsoft Entra ID","GitHub"]),
        flag("auth_required","Require authentication",False),opt("health","Modeled health",["Healthy","Unhealthy","Disabled"])
    ],["app_request","static_deploy","static_history"],3)
    # Add as accepted target for existing simple and advanced edge config.
    for k in ("Front Door","Application Gateway"):
        for x in cat[k]["fields"]:
            if x["key"]=="backends":x["kinds"].append("Static Web App");x["required"]=False
    for x in cat["Load Balancer"]["fields"]:
        if x["key"]=="backends":x["kinds"].append("AKS Cluster")
    for x in cat["CI/CD Pipeline"]["fields"]:
        if x["key"]=="target":x["kinds"].append("Static Web App")
    for k in cat:
        for x in cat[k]["fields"]:x.setdefault("section","General settings");x.setdefault("behavior","Configuration practice")
    # Networking and VM
    place("Virtual Network","Security","ddos encryption")
    place("Virtual Network","DNS servers","dns_servers")
    add("Virtual Network","DNS servers",[opt("dns_mode","DNS server assignment",["Azure-provided","Custom"]),flag("dns_auto_registration","Model DNS auto-registration")])
    add("Virtual Network","Security",[flag("bastion","Bastion enabled (configuration only)"),flag("firewall","Firewall enabled (configuration only)")])
    place("Subnet","Service integration","delegation private_endpoint_policies service_endpoint")
    add("Subnet","Service integration",[opt("outbound_access","Default outbound access",["Disabled","Enabled"]),ref("nat_gateway","NAT Gateway","NAT Gateway"),flag("private_link_service_policy","Private Link service network policies",False)])
    place("Virtual Machine","Basics","os size zone auth")
    place("Virtual Machine","Disks","disk_gb disk_type")
    place("Virtual Machine","Networking","public_ip")
    place("Virtual Machine","Management","identity patch")
    place("Virtual Machine","Monitoring","boot_diagnostics")
    add("Virtual Machine","Basics",[opt("availability","Availability options",["No infrastructure redundancy","Availability zone","Availability set"]),opt("security_type","Security type",["Standard","Trusted launch","Confidential (practice)"]),txt("admin_username","Administrator username","azureuser"),flag("spot","Azure Spot priority"),opt("license","Licensing",["Pay as you go","Existing license (practice)"])])
    add("Virtual Machine","Disks",[opt("disk_caching","OS disk host caching",["ReadWrite","ReadOnly","None"]),flag("delete_os_disk","Delete OS disk with VM",True),rec("data_disks","Data disks",[name("Disk name"),num("size","Size GiB",64,4,32767),opt("type","Storage type",["Standard SSD","Premium SSD","Standard HDD"]),opt("caching","Host caching",["None","ReadOnly","ReadWrite"]),num("lun","LUN",0,0,63)],"Practice changes to a disk inventory; disks are not provisioned.")])
    add("Virtual Machine","Networking",[opt("public_inbound","Public inbound ports",["None","SSH (22)","RDP (3389)","HTTP (80)","HTTPS (443)"]),flag("accelerated_networking","Accelerated networking"),flag("ip_forwarding","IP forwarding"),flag("delete_nic","Delete NIC with VM",True)])
    add("Virtual Machine","Management",[flag("auto_shutdown","Auto-shutdown enabled"),txt("shutdown_time","Shutdown time (24-hour)","19:00"),flag("backup_enabled","Backup enabled"),opt("assessment","Patch assessment",["Image default","Automatic by platform"])])
    add("Virtual Machine","Monitoring",[flag("guest_diagnostics","Guest diagnostics"),flag("vm_insights","VM insights"),ref("log_workspace","Log Analytics workspace","Log Analytics Workspace")])
    add("Virtual Machine","Advanced",[flag("secure_boot","Secure boot",True),flag("vtpm","vTPM",True),txt("extension_names","Extension names (practice only)","")])
    place("Storage Account","Basics","performance tier")
    place("Storage Account","Security","https_only public_access")
    place("Storage Account","Data protection","versioning soft_delete")
    place("Storage Account","Networking","network_public private_endpoint")
    add("Storage Account","Basics",[opt("account_kind","Account kind",["StorageV2","BlobStorage","BlockBlobStorage","FileStorage"])])
    add("Storage Account","Security",[opt("tls_version","Minimum TLS version",["1.2","1.3 (practice)"]),flag("shared_key","Allow storage account key access",True),opt("encryption","Encryption key type",["Microsoft-managed","Customer-managed (practice)"]),flag("infrastructure_encryption","Infrastructure encryption")])
    add("Storage Account","Data protection",[flag("container_soft_delete","Container soft delete",True),num("container_retention","Container retention days",7,1,365),flag("change_feed","Blob change feed"),flag("point_in_time_restore","Point-in-time restore"),num("restore_days","Restore retention days",6,1,364)])
    add("Storage Account","Networking",[opt("network_default","Default network rule",["Allow","Deny"]),txt("allowed_networks","Allowed IPv4 CIDRs (comma-separated)",""),flag("trusted_services","Allow trusted services (practice)",True)])
    add("Storage Account","Static website",[flag("static_website","Static website hosting",False),txt("index_document","Index document","index.html"),txt("error_document","Error document","404.html")],True)
    # AFD sections
    k="Front Door"
    place(k,"Basics","sku")
    place(k,"Endpoints","endpoint protocol https_redirect",True)
    place(k,"Origin groups","backends routing",True)
    place(k,"Health probes","probe_path probe_interval",True)
    place(k,"Routes","backend_protocol backend_port path cache",True)
    place(k,"Security","waf",True)
    add(k,"Basics",[opt("configuration_model","Configuration mode",["Simple","Advanced"],help="Advanced uses the named origin groups, origins and routes below; Simple uses the original ordered backend list.")],True)
    add(k,"Origin groups",[rec("origin_groups","Named origin groups",[name("Origin group name"),opt("probe_protocol","Probe protocol",["HTTPS","HTTP"]),opt("probe_method","Probe method",["HEAD","GET"]),field("probe_path","Probe path","/health"),num("interval","Probe interval seconds",30,5,300),num("sample_size","Sample size",4,1,16),num("success_samples","Successful samples required",3,1,16),num("latency_ms","Latency sensitivity ms",50,0,1000),flag("session_affinity","Session affinity")],"Names are referenced by origins and routes.")],True)
    add(k,"Origins",[rec("origins","Origins",[name("Origin name"),field("group","Origin group name","",required=True),ref("target","Target resource",targets,True),field("host","Origin hostname",""),field("host_header","Origin host header",""),num("http_port","HTTP port",80,1,65535),num("https_port","HTTPS port",443,1,65535),num("priority","Priority (1 highest)",1,1,5),num("weight","Weight",1000,1,1000),flag("enabled","Enabled",True),opt("probe_status","Modeled probe outcome",["Healthy","Unhealthy"]),flag("private_link","Private Link",False),opt("private_approval","Private endpoint approval",["Pending","Approved","Rejected"])],"Advanced trace filters disabled/unhealthy origins, selects best priority then deterministic weighted choice. Private Link check is a training abstraction.")],True)
    add(k,"Routes",[rec("routing_rules","Endpoint routes",[name("Route name"),field("host","Domain match (* or hostname)","*"),field("path","Path prefix","/"),field("group","Origin group name","",required=True),opt("protocol","Accepted protocol",["Both","HTTPS","HTTP"]),opt("forward","Forwarding protocol",["HTTPS","HTTP","Match request"]),flag("redirect","HTTPS redirect",True),flag("cache","Caching"),num("priority","Rule order",100,1,20000),flag("enabled","Enabled",True)],"Trace matches rule order, hostname, path and protocol.")],True)
    add(k,"Security",[flag("certificate_check","Origin certificate subject name validation",True),opt("tls_policy","Minimum TLS version",["1.2","1.3 (practice)"]),flag("managed_identity","Managed identity (practice)")])
    add(k,"Monitoring",[ref("log_workspace","Log Analytics workspace","Log Analytics Workspace"),flag("access_logs","Access logs"),flag("health_probe_logs","Health probe logs")])
    # App Gateway settings
    k="Application Gateway"
    place(k,"Basics","sku capacity autoscale")
    place(k,"Frontends","subnet public_ip")
    place(k,"Listeners","protocol frontend_port",True)
    place(k,"Backend pools","backends",True)
    place(k,"Backend settings","backend_protocol backend_port timeout",True)
    place(k,"Health probes","probe_path",True)
    place(k,"Routing rules","path",True)
    place(k,"Security","waf",True)
    add(k,"Basics",[opt("configuration_model","Configuration mode",["Simple","Advanced"],help="Advanced uses named listeners, backend pools, settings, probes and routing rules."),num("autoscale_min","Minimum instances",1,0,125),num("autoscale_max","Maximum instances",4,1,125),opt("zones","Availability zones",["None","Zone-redundant","1","2","3"])],True)
    add(k,"Frontends",[opt("frontend_type","Frontend IP type",["Public","Private"]),txt("private_ip","Private frontend IP","")])
    add(k,"Listeners",[rec("listeners","Listeners",[name("Listener name"),opt("frontend","Frontend",["Public","Private"]),opt("protocol","Protocol",["HTTPS","HTTP"]),num("port","Port",443,1,65535),field("hostname","Hostname (* wildcard)","*"),flag("enabled","Enabled",True),field("certificate_label","TLS certificate name (dummy label)","lab-cert")],"A rule references the listener by name.")],True)
    add(k,"Backend pools",[rec("pools","Backend pools",[name("Backend pool name"),refs("targets","Pool targets",targets,True)],"Select existing resources to populate the backend pool.")],True)
    add(k,"Health probes",[rec("probes","Custom probes",[name("Probe name"),opt("protocol","Protocol",["HTTP","HTTPS"]),field("host","Probe hostname","localhost"),field("path","Probe path","/health"),num("interval","Interval seconds",30,1,86400),num("timeout","Timeout seconds",30,1,86400),num("threshold","Unhealthy threshold",3,1,20),opt("outcome","Modeled probe result",["Healthy","Unhealthy"])],"Probe outcomes are controlled training inputs, not real HTTP probes.")],True)
    add(k,"Backend settings",[rec("backend_settings","Backend HTTP settings",[name("Setting name"),opt("protocol","Backend protocol",["HTTP","HTTPS"]),num("port","Backend port",80,1,65535),field("probe","Custom probe name",""),num("timeout","Request timeout seconds",30,1,86400),flag("cookie_affinity","Cookie-based affinity"),flag("draining","Connection draining"),num("drain_timeout","Drain timeout seconds",30,1,3600),field("host_override","Override backend host name","")],"Routing rules bind settings to a backend pool.")],True)
    add(k,"Routing rules",[rec("routing_rules","Routing rules",[name("Rule name"),num("priority","Rule priority",100,1,20000),field("listener","Listener name","",required=True),opt("type","Rule type",["Basic","Path-based"]),field("path","Path prefix","/"),field("pool","Backend pool name","",required=True),field("settings","Backend setting name","",required=True),flag("enabled","Enabled",True)],"Trace evaluates matching listeners and rules in priority order.")],True)
    add(k,"Security",[opt("ssl_policy","TLS policy",["Predefined","Custom (practice)"]),flag("http2","HTTP/2 support",True)])
    add(k,"Monitoring",[ref("log_workspace","Log Analytics workspace","Log Analytics Workspace"),flag("access_logs","Access logging"),flag("performance_logs","Performance logging")])
    # App / AKS.
    place("App Service","Basics","plan runtime")
    place("App Service","Configuration","hostname always_on")
    place("App Service","Networking","integration public_access")
    place("App Service","Monitoring","health_path")
    place("App Service","Authentication","identity")
    for k in ("App Service","Function App","Static Web App"):
        if k!="Static Web App":
            place(k,"Configuration","https_only")
            add(k,"Authentication",[opt("auth_provider","Identity provider",["None","Microsoft Entra ID","GitHub","Google"]),flag("auth_required","Require authentication"),opt("unauthenticated","Unauthenticated response",["401","403","302"]),flag("token_store","Token store",True),field("token_audience","Allowed audience (dummy identifier)","api://learning-app")],True)
        else:
            place(k,"Authentication","auth_provider auth_required",True)
            place(k,"Deployment","source branch app_location api_location output_location")
            place(k,"Configuration","index_document fallback https_only")
            place(k,"Networking","public_access")
        add(k,"Networking",[opt("unmatched_access","Unmatched IP action",["Allow","Deny"]),rec("access_rules","IP access restrictions",[name("Rule name"),num("priority","Priority",100,1,65535),opt("action","Action",["Allow","Deny"]),field("cidr","Source IPv4 CIDR","0.0.0.0/0")])],True)
        add(k,"Configuration",[rec("app_settings","Application settings (dummy values only)",[name("Setting name"),field("value","Training value","sample"),flag("slot_setting","Deployment slot setting")]),opt("tls_version","Minimum TLS version",["1.2","1.3 (practice)"]),flag("http2","HTTP/2",True)])
        add(k,"Monitoring",[flag("app_insights","Application Insights enabled"),ref("log_workspace","Log Analytics workspace","Log Analytics Workspace")])
        cat[k]["actions"].append("app_request") if "app_request" not in cat[k]["actions"] else None
    add("App Service","Deployment slots",[rec("slots","Deployment slots",[name("Slot name"),opt("state","Slot state",["Running","Stopped"]),flag("auto_swap","Auto swap"),num("traffic_percent","Routing traffic percentage",0,0,100)])])
    add("App Service","Deployment",[opt("deployment_source","Deployment source",["Manual","GitHub","Azure Repos","Container Registry"]),txt("branch","Deployment branch","main"),flag("continuous_deployment","Continuous deployment")])
    place("Function App","Basics","storage runtime plan")
    place("Function App","Functions","trigger handler",True)
    add("Function App","Configuration",[num("function_timeout","Function timeout seconds",300,1,3600),flag("always_ready","Always-ready instances"),flag("managed_identity","System-assigned managed identity")])
    place("AKS Cluster","Basics","sku version")
    place("AKS Cluster","Node pools","nodes size autoscale min_nodes max_nodes")
    place("AKS Cluster","Networking","network_plugin network_policy subnet service_cidr pod_cidr private_cluster ingress",True)
    place("AKS Cluster","Authentication","rbac")
    add("AKS Cluster","Node pools",[rec("node_pools","Additional node pools",[name("Pool name"),opt("mode","Mode",["User","System"]),opt("os","Operating system",["Linux","Windows"]),opt("size","Node SKU",["Standard_B2s","Standard_D2s_v5","Standard_D4s_v5"]),num("count","Node count",1,0,100),flag("autoscale","Autoscaling"),num("min","Minimum nodes",0,0,100),num("max","Maximum nodes",3,1,100)])])
    add("AKS Cluster","Networking",[txt("dns_ip","DNS service IP","10.96.0.10"),opt("outbound_type","Outbound type",["Load balancer","User-defined routing","Managed NAT gateway"]),opt("ingress_controller","Ingress controller",["None","NGINX (practice)","Application routing (practice)","Application Gateway (practice)"]),txt("ingress_ip","Ingress IPv4 (training IP)","192.0.2.80"),txt("ingress_host","Ingress hostname","aks.lab.example"),txt("ingress_path","Ingress path prefix","/")],True)
    add("AKS Cluster","Authentication",[flag("entra","Microsoft Entra integration"),flag("azure_rbac","Azure RBAC for Kubernetes"),flag("local_accounts","Local accounts enabled",True),flag("oidc","OIDC issuer"),flag("workload_identity","Workload identity")])
    add("AKS Cluster","Monitoring",[flag("container_insights","Container insights"),flag("managed_prometheus","Managed Prometheus"),ref("log_workspace","Log Analytics workspace","Log Analytics Workspace")])
    add("AKS Cluster","Security",[flag("defender","Defender for Containers"),flag("image_cleaner","Image cleaner"),opt("upgrade_channel","Automatic upgrade channel",["None","Patch","Stable","Rapid"])])
    # Operations / devops with meaningful stage and DR settings.
    place("CI/CD Pipeline","Basics","repository target build environment")
    place("CI/CD Pipeline","Code scanning","code_scan scan_scenario",True)
    place("CI/CD Pipeline","Approvals and checks","approval",True)
    add("CI/CD Pipeline","Build",[txt("branch","Trigger branch","main"),opt("agent_pool","Agent pool",["Microsoft-hosted (practice)","Self-hosted (practice)"]),txt("artifact","Artifact name","drop"),flag("unit_tests","Run unit tests",True),opt("test_outcome","Modeled test outcome",["Pass","Fail"])],True)
    add("CI/CD Pipeline","Code scanning",[flag("dependency_scan","Dependency scan",True),flag("static_scan","Static analysis",True),opt("severity_gate","Block scans at severity",["High","Critical"]),opt("finding_level","Scenario finding severity",["High","Critical"])],True)
    add("CI/CD Pipeline","Approvals and checks",[txt("approver","Approver label","Release reviewer"),flag("branch_control","Require trigger branch match",True),opt("branch_outcome","Branch control scenario",["Allowed","Blocked"]),num("approval_timeout","Approval timeout minutes (practice)",60,1,1440)],True)
    add("CI/CD Pipeline","Deployment",[opt("strategy","Deployment strategy",["Run once","Rolling (practice)","Canary (practice)"]),flag("post_deploy_check","Post-deployment health check",True),opt("deployment_outcome","Modeled deployed workload health",["Healthy","Unhealthy"])],True)
    place("Recovery Services Vault","Backup policy","target redundancy frequency retention")
    place("Recovery Services Vault","Disaster recovery","rpo rto secondary_region",True)
    add("Recovery Services Vault","Backup policy",[flag("soft_delete","Soft delete",True),num("soft_delete_retention","Soft delete retention days",14,14,180),flag("immutability","Immutable vault (practice)"),flag("cross_region_restore","Cross-region restore")])
    add("Recovery Services Vault","Disaster recovery",[opt("replication_type","Replication strategy",["Backup and restore","Active-passive","Active-active (practice)"]),num("replication_interval","Replication interval minutes",15,1,1440),txt("recovery_plan","Recovery plan name","dr-plan"),flag("test_failover","Test failover enabled",True)])
    place("Static Web App","Basics","sku hostname")
    # Additional metadata for services with no specific grouping.
    for k,spec in cat.items():
        for x in spec["fields"]:
            x.setdefault("section","General settings")
            x.setdefault("behavior","Configuration practice")
            if x["key"]=="health":x["section"]="Monitoring";x["behavior"]="Modeled behavior"
            if not x.get("help"):
                x["help"]=("Changes this value in the learning model; actual Azure platform behavior is not guaranteed." if x["behavior"]=="Modeled behavior" else "Saved for configuration practice; this field does not by itself provision or enforce an Azure service.")
        spec["sections"]=list(dict.fromkeys(x["section"] for x in spec["fields"]))
    order={
      "Virtual Machine":["Basics","Disks","Networking","Management","Monitoring","Advanced"],
      "Virtual Network":["Basics","IP addresses","DNS servers","Security"],
      "Subnet":["Basics","IP addresses","Networking","Service integration"],
      "Front Door":["Basics","Endpoints","Origin groups","Origins","Health probes","Routes","Security","Monitoring"],
      "Application Gateway":["Basics","Frontends","Listeners","Backend pools","Health probes","Backend settings","Routing rules","Security","Monitoring"],
      "App Service":["Basics","Deployment","Configuration","Networking","Authentication","Deployment slots","Monitoring"],
      "Function App":["Basics","Functions","Configuration","Networking","Authentication","Monitoring"],
      "Static Web App":["Basics","Deployment","Configuration","Networking","Authentication","Monitoring"],
      "Storage Account":["Basics","Networking","Security","Data protection","Static website","Monitoring"],
      "AKS Cluster":["Basics","Node pools","Networking","Authentication","Security","Monitoring"],
      "CI/CD Pipeline":["Basics","Build","Code scanning","Approvals and checks","Deployment"],
      "Recovery Services Vault":["Basics","Backup policy","Disaster recovery"],
    }
    for k,sections in order.items():cat[k]["sections"]=list(dict.fromkeys(sections+cat[k]["sections"]))
    explanations={
      "configuration_model":"Simple mode uses the old single pool. Advanced mode requires named objects and resolves their references during validation.",
      "dns_mode":"Custom DNS uses explicitly configured IPv4 servers; name resolution itself is not simulated by this setting.",
      "security_type":"Practice selecting VM security posture; Trusted Launch features require a compatible Azure image and size.",
      "data_disks":"Disk inventory includes size, LUN, storage type and caching. Duplicate LUNs are rejected.",
      "access_rules":"Rules are evaluated by ascending priority; the first matching IPv4 CIDR wins. The unmatched action applies otherwise.",
      "auth_required":"The test request must set its simulated authenticated flag, or the access check returns the configured denial.",
      "https_only":"The HTTP access model reports an HTTPS redirect; TLS itself is not performed.",
      "private_cluster":"Practice API-server privacy; separate ingress exposure controls the modeled application path.",
      "ingress":"Public or Private controls which request context can reach the modeled AKS service.",
      "ingress_ip":"A training IPv4 label, not a real load balancer address.",
      "static_website":"Enable the modeled storage static website origin before tracing requests to it.",
      "code_scan":"When enabled, a configured scan finding at a blocking severity prevents deployment.",
      "test_outcome":"A Fail scenario ends the pipeline after build.",
      "branch_control":"When enabled, a Blocked branch scenario stops the deployment gate.",
      "deployment_outcome":"Unhealthy fails the modeled post-deployment check when enabled.",
      "rpo":"Maximum acceptable modeled data loss in minutes. Compare with the scenario recovery-point age.",
      "rto":"Target modeled recovery duration in minutes. Compare with scenario failover time.",
      "private_endpoint":"Association is metadata; actual private DNS and service connectivity are not implemented."
    }
    active_nested={"target","group","http_port","https_port","priority","weight","enabled","probe_status","private_link","private_approval","path","protocol","forward","redirect","host","frontend","port","hostname","targets","outcome","probe","listener","type","pool","settings","action","cidr"}
    for spec in cat.values():
        for field in spec["fields"]:
            if field["key"] in explanations:field["help"]=explanations[field["key"]]
            if field["type"]=="records":
                for child in field["fields"]:
                    child.setdefault("behavior","Modeled selector / validated input" if field["behavior"]=="Modeled behavior" and child["key"] in active_nested else "Configuration practice")
                    child.setdefault("help","This is a setting on the named configuration object.")

