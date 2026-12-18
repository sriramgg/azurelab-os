// Catálogo de servicios del portal (menú, "All services", búsqueda).

export interface ServiceDef {
  id: string;
  label: string;
  icon: string;
  category: string;
  type?: string;
  href?: string;
  create?: string;
  keywords?: string;
  description?: string;
}

export const typeHref = (type: string) => `#/browse/${encodeURIComponent(type)}`;

export const SERVICES: ServiceDef[] = [
  { id: 'rg', label: 'Resource groups', icon: 'rg', category: 'General', href: '#/groups', create: 'rg', keywords: 'resource groups group', description: 'Logical containers for related resources.' },
  { id: 'all', label: 'All resources', icon: 'all', category: 'General', href: '#/resources', keywords: 'all resources', description: 'List all resources in your subscriptions.' },
  { id: 'subs', label: 'Subscriptions', icon: 'subscription', category: 'General', href: '#/subscriptions', keywords: 'subscriptions billing billing', description: 'Billing and access boundary.' },
  { id: 'vm', label: 'Virtual machines', icon: 'vm', category: 'Compute', type: 'Microsoft.Compute/virtualMachines', create: 'vm', keywords: 'virtual machines vm linux windows server', description: 'On-demand Linux and Windows servers (IaaS).' },
  { id: 'vmss', label: 'Virtual machine scale sets', icon: 'vmss', category: 'Compute', type: 'Microsoft.Compute/virtualMachineScaleSets', keywords: 'vmss scale sets', description: 'Groups of identical VMs with autoscaling.' },
  { id: 'disk', label: 'Disks', icon: 'disk', category: 'Compute', type: 'Microsoft.Compute/disks', keywords: 'disks managed', description: 'Managed disks for virtual machines.' },
  { id: 'webapp', label: 'App Services', icon: 'webapp', category: 'Web', type: 'Microsoft.Web/sites', create: 'webapp', keywords: 'web app service paas web applications functions', description: 'Fully managed web application hosting (PaaS).' },
  { id: 'plan', label: 'App Service plans', icon: 'plan', category: 'Web', type: 'Microsoft.Web/serverfarms', create: 'plan', keywords: 'app service plan', description: 'Compute capacity hosting web apps.' },
  { id: 'storage', label: 'Storage accounts', icon: 'storage', category: 'Storage', type: 'Microsoft.Storage/storageAccounts', create: 'storage', keywords: 'storage blob files queue tables', description: 'Cloud blobs, files, queues and tables.' },
  { id: 'sqlserver', label: 'SQL servers', icon: 'sqlserver', category: 'Databases', type: 'Microsoft.Sql/servers', create: 'sql', keywords: 'sql server azure sql', description: 'Logical server for Azure SQL databases.' },
  { id: 'sqldb', label: 'SQL databases', icon: 'sqldb', category: 'Databases', type: 'Microsoft.Sql/servers/databases', create: 'sql', keywords: 'sql database database', description: 'Managed relational database (PaaS).' },
  { id: 'vnet', label: 'Virtual networks', icon: 'vnet', category: 'Networking', type: 'Microsoft.Network/virtualNetworks', create: 'vnet', keywords: 'vnet virtual network subred subnet', description: 'Isolated private network in Azure.' },
  { id: 'nsg', label: 'Network security groups', icon: 'nsg', category: 'Networking', type: 'Microsoft.Network/networkSecurityGroups', create: 'nsg', keywords: 'nsg firewall reglas security group', description: 'Network traffic filtering rules.' },
  { id: 'pip', label: 'Public IP addresses', icon: 'pip', category: 'Networking', type: 'Microsoft.Network/publicIPAddresses', create: 'pip', keywords: 'public ip public', description: 'Publicly reachable IP addresses.' },
  { id: 'nic', label: 'Network interfaces', icon: 'nic', category: 'Networking', type: 'Microsoft.Network/networkInterfaces', keywords: 'nic network interface', description: 'Virtual network interfaces for VMs.' },
  { id:'gateway', label:'Application gateways', icon:'network', category:'Networking', type:'Microsoft.Network/applicationGateways',create:'gateway',keywords:'app gateway listener http', description:'Route HTTP requests to healthy backend resources.' },
  { id:'frontdoor', label:'Front Door profiles', icon:'network', category:'Networking',type:'Microsoft.Cdn/profiles',create:'frontdoor',keywords:'afd edge origin',description:'Test path routing and origin failover.' },
  { id: 'lb', create:'lb', label: 'Load balancers', icon: 'lb', category: 'Networking', type: 'Microsoft.Network/loadBalancers', keywords: 'balancer load', description: 'Distributes traffic among VMs.' },
  { id: 'dns', label: 'DNS zones', icon: 'dns', category: 'Networking', type: 'Microsoft.Network/dnsZones', create: 'dns', keywords: 'dns zone domain registration cname a txt mx', description: 'Hosts DNS records for your domains.' },
  { id: 'sb', label: 'Service Bus', icon: 'servicebus', category: 'Integration', type: 'Microsoft.ServiceBus/namespaces', create: 'servicebus', keywords: 'service bus queues themes messaging queue topic subscription', description: 'Send messages through queues and topics.' },
  { id: 'aks', label: 'Kubernetes services', icon: 'aks', category: 'Containers', type: 'Microsoft.ContainerService/managedClusters', create: 'aks', keywords: 'aks kubernetes k8s cluster', description: 'Run managed Kubernetes clusters.' },
  { id: 'acr', label: 'Container registries', icon: 'acr', category: 'Containers', type: 'Microsoft.ContainerRegistry/registries', create: 'acr', keywords: 'acr container registration docker images', description: 'Store private Docker images.' },
  { id: 'aci', label: 'Container instances', icon: 'aci', category: 'Containers', type: 'Microsoft.ContainerInstance/containerGroups', create: 'aci', keywords: 'aci container instances', description: 'Run a container without managing servers.' },
  { id: 'kv', label: 'Key vaults', icon: 'keyvault', category: 'Security', type: 'Microsoft.KeyVault/vaults', create: 'keyvault', keywords: 'key valt key secrets certified', description: 'Manage practice secrets, keys and certificates.' },
  { id: 'mi', label: 'Managed identities', icon: 'identity', category: 'Identity', type: 'Microsoft.ManagedIdentity/userAssignedIdentities', create: 'identity', keywords: 'managed identity identidad', description: 'Give simulated Azure resources an identity.' },
  { id: 'entra', label: 'Microsoft Entra ID', icon: 'entra', category: 'Identity', href: '#/entra', keywords: 'azure ad active directory users groups applications log in', description: 'Manage users, groups and app registrations.' },
  { id: 'monitor', label: 'Monitor', icon: 'monitor', category: 'Monitoring', href: '#/monitor', keywords: 'metric monitor alerts logs kql', description: 'Check metrics, alerts and logs.' },
  { id: 'law', label: 'Log Analytics workspaces', icon: 'loganalytics', category: 'Monitoring', type: 'Microsoft.OperationalInsights/workspaces', create: 'law', keywords: 'log analytics workspace kql', description: 'Query logs with KQL.' },
  { id: 'appi', label: 'Application Insights', icon: 'appinsights', category: 'Monitoring', type: 'Microsoft.Insights/components', create: 'appinsights', keywords: 'application insights apm telemetry', description: 'Monitor application performance.' },
  { id: 'cost', label: 'Cost Management', icon: 'cost', category: 'Management', href: '#/cost', keywords: 'cost budget budget billing', description: 'Analyze costs and budgets.' },
  { id: 'advisor', label: 'Advisor', icon: 'advisor', category: 'Management', href: '#/advisor', keywords: 'advisor recommendations', description: 'Review cost, security and reliability recommendations.' },
  { id: 'policy', label: 'Policy', icon: 'policy', category: 'Management', href: '#/policy', keywords: 'policy management government compliance', description: 'Manage governance rules and compliance.' },
  { id: 'graph', label: 'Resource Graph Explorer', icon: 'graph', category: 'Management', href: '#/graph', keywords: 'resource graph explorer kql inventory query', description: 'Query the resource inventory using KQL.' },
  { id: 'activity', label: 'Activity log', icon: 'monitor', category: 'Management', href: '#/monitor/activity', keywords: 'activity log record audit', description: 'See who changed a resource and when.' },
  { id: 'devops', label: 'Azure DevOps', icon: 'devops', category: 'DevOps', href: '#/devops', keywords: 'devops repos pipelines boards ci cd git', description: 'Work with repos, pipelines, boards and environments.' },
  { id: 'academy', label: 'Academy Azure Lab', icon: 'academy', category: 'Learning', href: '#/academy', keywords: 'academic courses levels exercises learn', description: 'Practice DevOps in guided labs.' },
  { id: 'ficheros', label: 'File guide', icon: 'academy', category: 'Learning', href: '#/academy/ficheros', keywords: 'env .env gitignore dockerignore funcignore node_modules package-lock tfstate secretos ficheros despliegue', description: 'Check which files belong in Git or a deployment.' },
  { id: 'mail', label: 'Mail (simulated)', icon: 'mail', category: 'Learning', href: '#/mail', keywords: 'email alerts', description: 'Read simulated alerts and notifications.' },
];

export function serviceHref(s: ServiceDef) {
  return s.href ?? (s.type ? typeHref(s.type) : '#/');
}

export function serviceForType(type: string): ServiceDef | undefined {
  return SERVICES.find((s) => s.type?.toLowerCase() === type.toLowerCase());
}

/** Asistente de creación por tipo de recurso. */
export const CREATE_FOR_TYPE: Record<string, string> = Object.fromEntries(SERVICES.filter((s) => s.type && s.create).map((s) => [s.type!.toLowerCase(), s.create!]));
