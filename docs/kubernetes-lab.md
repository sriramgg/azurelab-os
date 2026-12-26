# Diagnose an application on AKS

In this lab, you will deploy nginx, deliberately break the connection to it, and trace a request from an ingress to a pod. Use **AzureLab OS** for every step, including Cloud Shell. The lab runs a simulation. These commands can affect real resources if you run them in a real cloud environment.

![A test request to web.lab reaches an nginx pod in the training namespace and returns HTTP 200](images/aks-routing.png)

## 1. Prepare the cluster

Open **Kubernetes → Create** and choose a practice resource group. Name the cluster `aks-lab`. In **Node pools**, choose a system pool name and keep the default size and count. Review the settings and create the cluster. If a service is locked, use the Academy or enable Free mode in Settings.

In the cluster, open **Node pools → Add node pool**. Name it `apps`, select a size and create one node. Change the count to two and select **Scale**. The Nodes table now shows the additional capacity. Scaling a node pool changes worker capacity. Scaling a deployment changes the number of copies of an application.

## 2. Deploy and recover

1. Open **Workloads → + Namespace**, enter `training` and select **Create namespace**.
2. Select **Create deployment**. Keep `web`, image `nginx`, two replicas and container port `80`. Select **Deploy**. Wait for **2/2**.
3. Select **Scale**, enter `3` and apply the change. Check **Pods** for three running copies. Open **Logs** to see the startup messages.
4. Under **Deployments**, choose **Update image**. Enter `no-such-training-image` and apply. The new revision cannot pull its image. Inspect **Events** for the failure. The previous pods can stay available while the new revision is unhealthy.
5. Select **Roll back** and choose the previous nginx revision. Wait for **3/3**. Event history retains the earlier failure.

## 3. Repair a service

Use **Go to services and ingresses** to keep the same namespace selected. Create a service for `web`. Choose **LoadBalancer**, service port `80` and target port `8080`. Wait for three ready endpoints and a simulated external IP.

Select **Test HTTP → Send GET**. The service can find the pods, but nginx listens on port 80. **Edit** the service, change the target port to `80`, save and test again. Look for **HTTP 200** and the pod name. The returned HTML is shown as text.

| Observed result | What to check |
| --- | --- |
| No endpoints | Check the namespace, replicas, selector labels, image status and any named target port. |
| Ready endpoints and a target port error | Compare the target port with the application's actual listening port. |
| HTTP 404 | The request reached the application. Try the nginx path `/`. |
| No matching ingress | Verify the selected namespace, host and path. |

## 4. Trace a request

Open **Ingresses → Create ingress**. Keep `web-route`, host `web.lab`, path `/`, **Prefix** and backend `web:80`. Select **Test route**. Try `unmatched.lab`, then change the host back to `web.lab` and select **Send GET**. The trace shows the ingress name, service port and selected pod.

The lab compares whole path segments. A Prefix of `/api` accepts `/api/items` and rejects `/apis`. Exact requires the same path. Longer matches win, with Exact preferred for a tie. The host is local to this test panel. It does not register a DNS record, create a TLS certificate or expose a real network listener.

## 5. Verify the saved state

Open **Settings → Save now** and wait for confirmation. Reload the portal, reopen the cluster, select the `training` namespace and repeat the request. Reuse the same server and Docker volume between sessions.

For a second view, open **Connect** on the cluster and run the displayed credentials command in the simulated Cloud Shell. Then run the following commands there.

```sh
kubectl get deployments -n training
kubectl get pods -n training
kubectl get services,endpoints -n training
kubectl get ingress -n training
kubectl get events -n training
kubectl exec deployment/web -n training -- curl http://web:80/
```

The lab supports up to 100 replicas per deployment. The portal edits single-port services. Use the simulated `kubectl apply -f` for multi-port manifests. The HTTP test exercises a service from inside the simulated cluster. It does not verify external connectivity, actual container execution or production network policy.

## Independent readiness and liveness timing

In the deployment's **Probes** editor, set each HTTP path, period (1–300 seconds) and failure threshold (1–10) independently. For example, readiness can use 8 seconds and 4 failures while liveness uses 12 seconds and 2 failures. Blank paths disable that check. Existing probe values remain unchanged until you save.
