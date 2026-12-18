# AzureLab OS 3.3 practice guide

Run these exercises in your local simulator. You can use **Settings → Data → Export** to keep a separate copy before you begin. Use sample data and credentials. The lab stores simulated files, settings, history and secrets together.

## 1. Diagnose private connectivity

1. Create two virtual networks with address spaces `10.10.0.0/16` and `10.20.0.0/16`. Give each a subnet using the first /24 in its address space. Try an overlapping subnet and confirm validation rejects it.
2. Create a running Linux VM in each subnet. Open the destination VM’s **Networking** page. Under **Connection troubleshoot**, choose the other VM and check TCP port 22.
3. Add reciprocal peering with virtual network access enabled. Check the route again. A one-way peering or a disabled access flag should prevent private connectivity.
4. Add an outbound TCP deny rule on the source NIC’s NSG for destination port 22. Run the test, identify the blocking rule, then remove that rule. Repeat with an inbound deny rule on the destination.

The simulator checks the local network or a direct peer, both directions of NSG filtering, and a simulated listener. The source port is 49152. This exercise does not model transit routing or a packet capture.

## 2. Trace an HTTP request

1. Create two running App Service web apps. Create an **Application Gateway** with one primary origin and one backup. Keep both the route prefix and probe path at `/`.
2. Create a **Front Door profile** with the gateway as its primary origin. Open **Test routing** with `/`. The trace should show two healthy hops.
3. Stop the primary app. Test again and inspect the backup choice. Stop both apps to get HTTP 503. Restart both.
4. Set the Front Door path prefix to `/shop`. A request to `/shopping` should return 404 because it misses the path boundary. A matching request is forwarded with its original path.
5. For the load balancer exercise, create a Linux VM with a web server listening on port 80 in the same region as your load balancer. Allow client HTTP and health checks through the NSG. In the load balancer, choose the VM, use **Configure HTTP**, then **Test port 80**. Try a probe path that returns 404.

These are local routing exercises. A probe succeeds on HTTP 200. Each test can add simulated probe requests to app logs. The lab uses one ordered pair of origins, a synthetic private source for gateway-to-VM traffic, and a port 80 load balancing example. The lab command `az network lab-route` is specific to this simulator. No traffic is sent to Azure. TLS termination, WAF and real gateway subnet placement are outside this model.

## 3. Scale and repair a Kubernetes deployment

Start with the nginx deployment in the [Kubernetes lab](kubernetes-lab.md). Go to **Workloads → Deployments**.

- Choose **Autoscale**. Set the range to 1–5, CPU target to 60 and demand to 240. Expect four replicas. Demand of 900 should stop at five. Demand of zero should return to one.
- Demand represents total simulated CPU load as a percentage of one pod’s request. The controller rounds demand divided by target up to a whole pod, then applies both limits. Manually scaling to zero pauses it. Use **Disable autoscale** to resume manual control.
- Choose **Probes**. Use port 80, readiness path `/missing` and liveness path `/`. Check **Events** for the failed readiness probe. The old ready revision can keep serving requests.
- Change readiness to `/` and liveness to `/missing`. Repeated failures restart the container. Restore both paths to `/` and check the ready count.

This model checks HTTP paths on the first container. The workload uses synthetic demand and simulated time. It does not run a metrics server or real application containers.

## 4. Investigate a failure

Create a Log Analytics workspace. Open the AKS resource, choose **Cluster configuration**, select the workspace and click **Enable monitoring**. Choose **Open container logs**, then run **Kubernetes warnings** and **Container logs** with Shift+Enter. Match the pod name and namespace with the workload’s Events tab. The lab reads retained simulated events. Older events can be missing after history is trimmed.

Try **Failed operations** to inspect activity correlation IDs. For a metric alert, check the resource, time window, aggregation and enabled action group. Count measures the number of samples. Total adds their values. All conditions must match on the monitored resource. Notification emails remain in the lab.

## 5. Work with existing labs

Starter files and instructions use English. Existing files and resource names are preserved. Older exercises may still use identifiers such as `rg-nivel7` or `samples/web-estatica`. Keep the exact spelling for checks that reference those names.

## 6. Recover a previous save

The local server stores up to three earlier versions **per file** in `/data/snapshots` in the Docker volume, or `data/snapshots` under a Node checkout. It saves the prior state on the first changed overwrite, then on a changed save after 15 minutes. Removing a resource or resource group, changing the cloud account or removing Academy progress keys also triggers a snapshot. The server takes no scheduled copies while the lab is idle. A failed checkpoint prevents that overwrite. Check disk space before retrying.

1. Export your current lab and close other lab tabs.
2. In **Settings → Data**, click **Recovery points**. Download the desired Cloud or Academy version and check its time.
3. Choose **Import** and select the downloaded JSON. Confirm only if you want to replace that part of the current lab. A cloud import replaces the entire simulated cloud.
4. Wait for the saved status. Reload and inspect your resource groups or Academy progress.

Snapshots share the Docker volume with the primary state. Keep a separate export in a safe place. The Windows launcher also creates verified backups under `%USERPROFILE%\AzureLabData\backups` during an upgrade. Never delete the volume to update the lab.
