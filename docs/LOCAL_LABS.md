# Optional actual local runtime labs (manual)

Start one demanding runtime at a time on an 8 GB laptop. These require separately installed tools; no tool is silently installed by the portal. Manual commands only target local infrastructure. Stop and remove resources after learning.

## Terraform: real CLI state, no Azure credentials

Install Terraform from its official distribution. In PowerShell, cd into labs/real-local/terraform:
```
terraform init
terraform validate
terraform plan -out=learning.tfplan
terraform apply learning.tfplan
terraform output
terraform state list
terraform destroy
```
The built-in terraform_data resources model VNet/subnet data, not actual networks. Review plan before apply/destroy. No Azure provider.

## Ansible: actual localhost debug/assert tasks

Ansible is normally run from Linux/WSL. Install Ansible in that environment using your preferred official installation method. In the project:
```
ansible-playbook -i localhost, labs/real-local/ansible/playbook.yml --check
ansible-playbook -i localhost, labs/real-local/ansible/playbook.yml
```
No remote host, package installation or system modification is performed.

## Functions: actual local HTTP function

Install Azure Functions Core Tools v4 and compatible Python. Start an Azurite instance on standard development ports (separate from the portal's dynamically mapped Azurite adapter):
```
docker run --rm --name azurelab-function-storage -p 127.0.0.1:10000:10000 -p 127.0.0.1:10001:10001 -p 127.0.0.1:10002:10002 mcr.microsoft.com/azure-storage/azurite:latest
```
In another terminal, cd to labs/real-local/functions, create/activate a Python virtual environment, install requirements.txt and run:
```
func start --address 127.0.0.1
```
Open http://127.0.0.1:7071/api/hello?name=Sriram.
Stop both services with Ctrl+C. The included app is an anonymous local test route; do not publish it or use production data. Verify your installed Core Tools supports the chosen address flag (func start --help).

## Kubernetes: actual kind cluster (optional, RAM-intensive)

Install Docker Desktop, kind and kubectl from their official projects. In labs/real-local/kubernetes:
```
kind create cluster --name azurelab --config kind-config.yaml
kubectl --context kind-azurelab apply -f workload.yaml
kubectl --context kind-azurelab get pods,svc
kubectl --context kind-azurelab rollout status deployment/azurelab-sample
kubectl --context kind-azurelab scale deployment/azurelab-sample --replicas=2
kubectl --context kind-azurelab get pods
kind delete cluster --name azurelab
```
The sample HTTP NodePort is exposed only on 127.0.0.1:8088. The cluster may need to download images; check available RAM and port availability first. This is local Kubernetes, not AKS.

## Azure DevOps workflow file

The AzureLab root azure-pipelines.yml includes validation/unit tests, dependency audit and a safe illustrative deployment job. If you create a real Azure DevOps project, configure an environment called AzureLab-Learning and add its approval/check in the Azure DevOps service. The final deployment echoes a message only. Actual hosted build agents and service availability are not included in the local simulator.

Optional GitHub Actions workflow runs unit tests and JavaScript syntax checks. Neither remote CI pipeline was executed as part of this deliverable.
