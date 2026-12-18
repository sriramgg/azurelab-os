// az appservice plan / webapp / functionapp.
import { register, group, A, cliError, type Args, type AzCtx, type AzArg } from '../framework';
import { getState, changed } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { authorize, createResourceGroup, deleteResource, findRg, findResource, patchResource, putResource } from '../../../engine/arm';
import { resourceId } from '../../../engine/ids';
import { APP_SERVICE_SKUS, WEB_RUNTIMES, findLocation, findRuntime } from '../../../engine/catalog';
import { ciEq, nowIso } from '../../../engine/util';
import { flat, getRes, listInSub, op, requireRg } from '../helpers';
import { appSettingsList, deleteAppSettings, deployContent, setAppSettings, setSiteConfig, setSiteState, swapSlots, getSite } from '../../../engine/services/web';
import { slotsOf } from '../../../engine/providers/web';
import { resolveIdentity } from '../../../engine/providers/identity';
import { createRoleAssignment } from '../../../engine/services/identity';
import { readZip } from '../../fs';
import { delay, hint } from '../../commands/util';
import { riskyFiles } from '../../../engine/fileRules';

const T_PLAN = 'Microsoft.Web/serverfarms';
const T_SITE = 'Microsoft.Web/sites';
const T_SLOT = 'Microsoft.Web/sites/slots';

group('appservice', 'Administra App Service.');
group('appservice plan', 'Manages App Service plans.');
group('webapp', 'Manages web applications.');
group('webapp config', 'Set up a web application.');
group('webapp config appsettings', 'Application configuration (environment variables).');
group('webapp config connection-string', 'Connection strings of the application.');
group('webapp deployment', 'Manages web application implementations.');
group('webapp deployment slot', 'Manages implementation slots.');
group('webapp deployment source', 'Manages the implementation source.');
group('webapp log', 'Manages web application records.');
group('webapp identity', 'Manages the managed identity of the web application.');
group('webapp traffic-routing', 'Traffic routing between slots (production tests).');
group('functionapp', 'Manages feature applications (Azure Functions).');
group('functionapp config appsettings', 'Function application configuration.');
group('functionapp deployment source', 'Origin of implementation of the application of functions.');

const planTable = (r: any) => (Array.isArray(r) ? r : [r]).map((p: any) => ({ Name: p.name, Location: p.location, Status: p.status, ResourceGroup: p.resourceGroup, Sku: p.sku?.name, Instances: p.sku?.capacity, Kind: p.kind }));
const siteTable = (r: any) => (Array.isArray(r) ? r : [r]).map((s: any) => ({ Name: s.name, Location: s.location, State: s.state, ResourceGroup: s.resourceGroup, DefaultHostName: s.defaultHostName, AppServicePlan: String(s.serverFarmId ?? '').split('/').pop() }));

function siteJson(site: any) {
  const out = flat(site);
  if (out.siteConfig) out.siteConfig = { ...out.siteConfig, appSettings: null, connectionStrings: null };
  return out;
}

function planId(ctx: AzCtx, plan: string, rg: string): string {
  if (plan.startsWith('/')) return plan;
  const own = findResource(resourceId(ctx.subscriptionId, rg, T_PLAN, plan));
  if (own) return own.id;
  const any = getState().resources.find((r) => ciEq(r.type, T_PLAN) && ciEq(r.name, plan) && r.subscriptionId === ctx.subscriptionId);
  if (any) return any.id;
  throw new ArmError('ServerFarmNotFound', `The plan '${plan}' doesn't exist in the resource group '${rg}'.`, 404, 'Crea primero el plan: az appservice plan create -g <grupo> -n <plan> --sku B1 --is-linux');
}

/** Resuelve la app (o una de sus ranuras con --slot). */
function siteArg(ctx: AzCtx, a: Args, type = T_SITE) {
  const site = getRes(ctx, a, type);
  if (!a.slot || ciEq(a.slot, 'production')) return site;
  const slot = slotsOf(site, getState()).find((x) => ciEq(x.name.split('/')[1], a.slot));
  if (!slot) throw new ArmError('ResourceNotFound', `The Resource 'Microsoft.Web/sites/${site.name}/slots/${a.slot}' under resource group '${site.resourceGroup}' was not found.`, 404);
  return slot;
}

const slotArg: AzArg = { name: 'slot', opts: ['--slot', '-s'], help: 'Slot name (default, production).' };
const siteArgs: AzArg[] = [A.rg(false), A.name('Nombre de la aplicación web.', false), A.ids()];

// ---------------------------------------------------------------- plan

register({
  path: 'appservice plan create',
  summary: 'Create a App Service plan.',
  args: [
    A.rg(),
    A.name('Nombre del plan.'),
    A.location(),
    A.sku('Plan de tarifa.', APP_SERVICE_SKUS.map((s) => s.name), 'B1'),
    { name: 'is_linux', opts: ['--is-linux'], help: 'Linux plan (default, Windows).', type: 'bool' },
    { name: 'number_of_workers', opts: ['--number-of-workers'], help: 'Number of instances.', type: 'int' },
    { name: 'per_site_scaling', opts: ['--per-site-scaling'], help: 'Scaled by application.', type: 'bool' },
    { name: 'zone_redundant', opts: ['--zone-redundant'], help: 'Zone redundancy.', type: 'bool' },
    A.tags(),
  ],
  examples: [{ title: 'Basic Linux plan.', cmd: 'az appservice plan create -g rg-lab -n asp-lab --sku B1 --is-linux' }],
  table: planTable,
  longRunning: true,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const r = await putResource({ type: T_PLAN, name: a.name, location: a.location, tags: a.tags, kind: a.is_linux ? 'linux' : 'app', sku: { name: a.sku, capacity: a.number_of_workers ?? 1 }, properties: { reserved: !!a.is_linux, perSiteScaling: a.per_site_scaling, zoneRedundant: a.zone_redundant } }, rg.name, op(ctx));
    return flat(r);
  },
});

register({
  path: 'appservice plan list',
  summary: 'Lists the plans for App Service.',
  args: [A.rg(false)],
  table: planTable,
  run: (a, ctx) => listInSub(ctx, T_PLAN, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'appservice plan show',
  summary: 'Shows a App Service plan.',
  args: [A.rg(false), A.name('Nombre del plan.', false), A.ids()],
  table: planTable,
  run: (a, ctx) => flat(getRes(ctx, a, T_PLAN)),
});

register({
  path: 'appservice plan update',
  summary: 'Scale a plan: vertically (--sku) or horizontally (--number-of-workers).',
  args: [A.rg(false), A.name('Nombre del plan.', false), A.ids(), { name: 'sku', opts: ['--sku'], help: 'New tariff plan (vertical scaling).' }, { name: 'number_of_workers', opts: ['--number-of-workers'], help: 'Number of instances (horizontal scaling).', type: 'int' }, A.tags()],
  examples: [{ title: 'Scale to S1 with 2 instances.', cmd: 'az appservice plan update -g rg-lab -n asp-lab --sku S1 --number-of-workers 2' }],
  table: planTable,
  async run(a, ctx) {
    const p = getRes(ctx, a, T_PLAN);
    const r = await putResource({ type: T_PLAN, name: p.name, location: p.location, tags: a.tags ?? p.tags, kind: p.kind, sku: { name: a.sku ?? p.sku!.name, capacity: a.number_of_workers ?? p.sku!.capacity }, properties: { ...p.properties } }, p.resourceGroup, op(ctx));
    return flat(r);
  },
});

register({
  path: 'appservice plan delete',
  summary: 'Remove a App Service plan.',
  args: [A.rg(false), A.name('Nombre del plan.', false), A.ids(), A.yes()],
  confirm: 'Are you sure you want to delete the app service plan?',
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_PLAN).id, op(ctx));
    return undefined;
  },
});

// ---------------------------------------------------------------- webapp

register({
  path: 'webapp create',
  summary: 'Creates a web application in an existing plan.',
  args: [
    A.rg(),
    A.name('Nombre de la app: será <nombre>.azurewebsites.net, único en todo Azure.'),
    { name: 'plan', opts: ['--plan', '-p'], help: 'Name or ID of the App Service plan.', required: true },
    { name: 'runtime', opts: ['--runtime', '-r'], help: 'Runtime pile, e.g. "NODE:20-lts", "PYTHON:3.12", "DOTNETCORE:8.0". See `az webapp list-runtimes`.' },
    { name: 'container_image', opts: ['--container-image-name', '--deployment-container-image-name', '-i'], help: 'Image of container (e.g. miacr.azurecr.io/app:v1).' },
    { name: 'assign_identity', opts: ['--assign-identity'], help: 'Enable a system-assigned managed identity. The default value is [system].', type: 'list', implicitItem: '[system]' },
    { name: 'role', opts: ['--role'], help: 'Role for identity.' },
    { name: 'scope', opts: ['--scope'], help: 'Role area.' },
    { name: 'https_only', opts: ['--https-only'], help: 'Redirect HTTP to HTTPS.', type: 'bool' },
    { name: 'deployment_local_git', opts: ['--deployment-local-git', '-l'], help: 'Habilita git local.', type: 'bool' },
    A.tags(),
  ],
  examples: [{ title: 'App Node 20 in a Linux plan.', cmd: 'az webapp create -g rg-lab -p asp-lab -n app-lab-ana123 --runtime "NODE:20-lts"' }],
  table: siteTable,
  longRunning: true,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const pid = planId(ctx, a.plan, rg.name);
    const plan = findResource(pid)!;
    let fx: string | undefined;
    if (a.container_image) fx = `DOCKER|${a.container_image}`;
    else if (a.runtime) {
      const rt = findRuntime(a.runtime);
      if (!rt) throw cliError(`Linux Runtime '${a.runtime}' is not supported. Run 'az webapp list-runtimes --os-type linux' to cross check`, 'Formato: "NODE:20-lts", "PYTHON:3.12"...');
      if ((rt.os === 'linux') !== !!plan.properties.reserved) throw cliError(`The runtime '${a.runtime}' is not supported on a ${plan.properties.reserved ? 'Linux' : 'Windows'} plan.`);
      fx = rt.fx;
    } else if (plan.properties.reserved) ctx.warn('--runtime not indicated: the app is created without runtime stack (as in the actual CLI, you will have to configure it later with "az webapp config set --linux-fx-version").');
    const existing = findResource(resourceId(ctx.subscriptionId, rg.name, T_SITE, a.name));
    if (existing) ctx.warn(`Webapp '${a.name}' already exists. The command will use the existing app's settings.`);
    const site = await putResource(
      {
        type: T_SITE,
        name: a.name,
        location: plan.location,
        tags: a.tags,
        kind: a.container_image ? 'app,linux,container' : undefined,
        identity: a.assign_identity ? { type: 'SystemAssigned' } : undefined,
        properties: { serverFarmId: pid, httpsOnly: a.https_only, siteConfig: { linuxFxVersion: fx } },
      },
      rg.name,
      op(ctx),
    );
    if (a.assign_identity && a.role && a.scope && site.identity?.principalId) createRoleAssignment({ assignee: site.identity.principalId, role: a.role, scope: a.scope }, ctx.principal);
    if (a.container_image) {
      const { resolveImage } = await import('../../../engine/services/kube');
      const r = resolveImage(a.container_image, site.identity?.principalId ? { type: 'ServicePrincipal', objectId: site.identity.principalId, name: '', displayName: site.name } : null, getState());
      if (r.ok) site.data!.content = { files: r.pkg!.files, version: 1, deployedAt: nowIso(), by: 'container', kind: 'container', publicImage: r.pkg!.publicImage };
      else site.data!.logs = [...(site.data!.logs ?? []), `${nowIso()}  ERROR - Pull image failed: ${r.message}`];
    }
    return { ...siteJson(site), ftpPublishingUrl: `ftps://waws-prod-am2-${a.name.length}.ftp.azurewebsites.windows.net/site/wwwroot` };
  },
});

register({
  path: 'webapp list',
  summary: 'List web applications.',
  args: [A.rg(false)],
  table: siteTable,
  run: (a, ctx) => listInSub(ctx, T_SITE, a.resource_group).filter((s) => !String(s.kind).includes('functionapp')).map(siteJson),
});

register({
  path: 'webapp show',
  summary: 'Displays a web application.',
  args: [...siteArgs, slotArg],
  table: siteTable,
  run: (a, ctx) => siteJson(siteArg(ctx, a)),
});

register({
  path: 'webapp update',
  summary: 'Updates a web application (HTTPS only, affinity...).',
  args: [...siteArgs, slotArg, { name: 'https_only', opts: ['--https-only'], help: 'Redirect HTTP to HTTPS.', type: 'bool' }, { name: 'client_affinity_enabled', opts: ['--client-affinity-enabled'], help: 'Affinity of session (ARR).', type: 'bool' }, A.tags()],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    patchResource(site.id, (r) => {
      if (a.https_only !== undefined) r.properties.httpsOnly = a.https_only;
      if (a.client_affinity_enabled !== undefined) r.properties.clientAffinityEnabled = a.client_affinity_enabled;
      if (a.tags) r.tags = a.tags;
    }, { principal: ctx.principal });
    return siteJson(site);
  },
});

register({
  path: 'webapp delete',
  summary: 'Removes a web application.',
  args: [...siteArgs, slotArg, { name: 'keep_empty_plan', opts: ['--keep-empty-plan'], help: 'Keep the plan empty.', type: 'bool' }],
  async run(a, ctx) {
    const site = siteArg(ctx, a);
    await deleteResource(site.id, op(ctx));
    return undefined;
  },
});

for (const [verb, state, summary] of [['start', 'Running', 'Inicia una aplicación web.'], ['stop', 'Stopped', 'Detiene una aplicación web.'], ['restart', 'Restart', 'Reinicia una aplicación web.']] as const) {
  register({
    path: `webapp ${verb}`,
    summary,
    args: [...siteArgs, slotArg],
    async run(a, ctx) {
      await setSiteState(siteArg(ctx, a).id, state, ctx.principal);
      return undefined;
    },
  });
}

register({
  path: 'webapp browse',
  summary: 'Open the web application in the browser.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    const url = `https://${site.properties.defaultHostName}`;
    ctx.sess.ui.openUrl?.(url);
    ctx.io.err(`Abriendo ${url} en el navegador simulado...\n`);
    return undefined;
  },
});

register({
  path: 'webapp list-runtimes',
  summary: 'List available runtime batteries.',
  noLogin: true,
  args: [{ name: 'os_type', opts: ['--os-type', '--os'], help: 'Operating system.', choices: ['linux', 'windows'] }],
  run(a) {
    return WEB_RUNTIMES.filter((r) => !a.os_type || r.os === a.os_type).map((r) => r.id);
  },
});

// ---------------------------------------------------------------- config

register({
  path: 'webapp config appsettings set',
  summary: 'Sets the application settings (environment variables). The app is restarted.',
  args: [...siteArgs, slotArg, { name: 'settings', opts: ['--settings'], help: 'CLAVE=VALOR pairs separated by spaces.', type: 'kv' }, { name: 'slot_settings', opts: ['--slot-settings'], help: 'CLAVE=VALOR pairs "sticky" (not swapped in a swap).', type: 'kv' }],
  examples: [
    { title: 'Define environment variables.', cmd: 'az webapp config appsettings set -g rg-lab -n app-lab --settings GREETING="Hola" APP_ENV=prod' },
    { title: 'Reference to a Key Vault secret.', cmd: 'az webapp config appsettings set -g rg-lab -n app-lab --settings DB_PASSWORD="@Microsoft.KeyVault(SecretUri=https://kv-lab.vault.azure.net/secrets/db-password/)"' },
  ],
  run(a, ctx) {
    if (!a.settings && !a.slot_settings) throw cliError('use error: --settings |--slot-settings', undefined, true);
    return setAppSettings(siteArg(ctx, a).id, a.settings ?? {}, a.slot_settings ?? {}, ctx.principal);
  },
});

register({
  path: 'webapp config appsettings list',
  summary: 'Displays the application settings.',
  args: [...siteArgs, slotArg],
  table: (r: any[]) => r.map((x) => ({ Name: x.name, Value: x.value, SlotSetting: x.slotSetting })),
  run(a, ctx) {
    const site = siteArg(ctx, a);
    authorize(ctx.principal, `${site.type}/config/list/action`, site.id);
    return appSettingsList(site);
  },
});

register({
  path: 'webapp config appsettings delete',
  summary: 'Removes configuration values.',
  args: [...siteArgs, slotArg, { name: 'setting_names', opts: ['--setting-names'], help: 'Names to be removed.', type: 'list', required: true }],
  run(a, ctx) {
    return deleteAppSettings(siteArg(ctx, a).id, a.setting_names, ctx.principal);
  },
});

register({
  path: 'webapp config connection-string set',
  summary: 'Sets connection chains.',
  args: [...siteArgs, slotArg, { name: 'connection_string_type', opts: ['--connection-string-type', '-t'], help: 'Guy.', choices: ['SQLAzure', 'SQLServer', 'MySql', 'PostgreSQL', 'Custom', 'RedisCache', 'DocDb', 'ServiceBus', 'EventHub', 'ApiHub', 'NotificationHub'], required: true }, { name: 'settings', opts: ['--settings'], help: 'Pairs NOMBRE=CADENA.', type: 'kv', required: true }],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    patchResource(site.id, (r) => {
      const list: any[] = r.properties.siteConfig.connectionStrings ?? [];
      for (const [k, v] of Object.entries<string>(a.settings)) {
        const i = list.findIndex((x) => x.name === k);
        const entry = { name: k, connectionString: v, type: a.connection_string_type };
        if (i >= 0) list[i] = entry;
        else list.push(entry);
      }
      r.properties.siteConfig.connectionStrings = list;
    }, { principal: ctx.principal, action: `${site.type}/config/write`, opName: 'Update connection strings' });
    return Object.fromEntries((site.properties.siteConfig.connectionStrings ?? []).map((c: any) => [c.name, { type: c.type, value: c.connectionString }]));
  },
});

register({
  path: 'webapp config connection-string list',
  summary: 'List the connection strings.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    return (site.properties.siteConfig.connectionStrings ?? []).map((c: any) => ({ name: c.name, slotSetting: false, type: c.type, value: c.connectionString }));
  },
});

register({
  path: 'webapp config set',
  summary: 'General Settings: Always On, Runtime version, TLS, Start command, Health Check...',
  args: [
    ...siteArgs,
    slotArg,
    { name: 'always_on', opts: ['--always-on'], help: 'Keeps the app loaded (not available in Free).', type: 'bool' },
    { name: 'linux_fx_version', opts: ['--linux-fx-version'], help: 'Runtime Linux, p. ej. "NODE|20-lts".' },
    { name: 'min_tls_version', opts: ['--min-tls-version'], help: 'Minimum TLS.', choices: ['1.0', '1.1', '1.2', '1.3'] },
    { name: 'http20_enabled', opts: ['--http20-enabled'], help: 'HTTP/2.', type: 'bool' },
    { name: 'ftps_state', opts: ['--ftps-state'], help: 'State FTPS.', choices: ['AllAllowed', 'FtpsOnly', 'Disabled'] },
    { name: 'startup_file', opts: ['--startup-file'], help: 'Start command.' },
    { name: 'health_check_path', opts: ['--generic-configurations', '--health-check-path'], help: 'Status check path.' },
    { name: 'number_of_workers', opts: ['--number-of-workers'], help: 'Instances of this app (with scaling per application).', type: 'int' },
  ],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    const cfg: Record<string, any> = {};
    if (a.always_on !== undefined) cfg.alwaysOn = a.always_on;
    if (a.linux_fx_version) {
      const rt = findRuntime(a.linux_fx_version);
      if (!rt && !String(a.linux_fx_version).toUpperCase().startsWith('DOCKER|')) throw cliError(`Linux Runtime '${a.linux_fx_version}' is not supported.`);
      cfg.linuxFxVersion = rt?.fx ?? a.linux_fx_version;
    }
    if (a.min_tls_version) cfg.minTlsVersion = a.min_tls_version;
    if (a.http20_enabled !== undefined) cfg.http20Enabled = a.http20_enabled;
    if (a.ftps_state) cfg.ftpsState = a.ftps_state;
    if (a.startup_file !== undefined) cfg.appCommandLine = a.startup_file;
    if (a.health_check_path) cfg.healthCheckPath = String(a.health_check_path).replace(/^.*healthCheckPath["']?\s*[:=]\s*["']?/, '').replace(/["'}]/g, '');
    if (a.number_of_workers) cfg.numberOfWorkers = a.number_of_workers;
    const c = setSiteConfig(site.id, cfg, ctx.principal);
    return { ...c, appSettings: null, connectionStrings: null };
  },
});

register({
  path: 'webapp config show',
  summary: 'Displays the general settings.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const c = siteArg(ctx, a).properties.siteConfig;
    return { ...c, appSettings: null, connectionStrings: null };
  },
});

// ---------------------------------------------------------------- despliegue

function readPackage(ctx: AzCtx, src: string, type?: string): Record<string, string> {
  const abs = ctx.sess.resolve(src);
  if (ctx.sess.fs.isDir(abs)) return ctx.sess.fs.snapshot(abs, (rel) => rel.startsWith('.git/') || rel === '.git' || rel.startsWith('node_modules/'));
  let content: string;
  try {
    content = ctx.sess.fs.readFile(abs);
  } catch {
    throw cliError(`Either '${src}' is not a valid local file path or you do not have permissions to access it`);
  }
  const zip = readZip(content);
  if (zip) return zip;
  if (type === 'zip' || src.endsWith('.zip')) throw cliError(`'${src}' is not a valid zip file. Believe it with: zip -r app.zip .`);
  return { [src.split('/').pop()!]: content };
}

register({
  path: 'webapp deploy',
  summary: 'Spread a package (zip, static file...) into a web application.',
  args: [...siteArgs, slotArg, { name: 'src_path', opts: ['--src-path'], help: 'Package path (e.g. app.zip).' }, { name: 'src_url', opts: ['--src-url'], help: 'URL of the package (not supported).', hidden: true }, { name: 'type', opts: ['--type'], help: 'Type of artifact.', choices: ['zip', 'war', 'jar', 'ear', 'lib', 'startup', 'static'] }, { name: 'target_path', opts: ['--target-path'], help: 'Destination route.' }, { name: 'restart', opts: ['--restart'], help: 'Restart after deployment.', type: 'bool' }, { name: 'async', opts: ['--async'], help: 'Asynchronous.', type: 'bool' }, { name: 'clean', opts: ['--clean'], help: 'Cleans up fate.', type: 'bool' }],
  examples: [{ title: 'Deploy a zip.', cmd: 'cd ~/samples/app-node && zip -r app.zip . && az webapp deploy -g rg-lab -n app-lab --src-path app.zip --type zip' }],
  longRunning: true,
  async run(a, ctx) {
    if (!a.src_path) throw cliError('use error: --src-path | --src-url', undefined, true);
    const site = siteArg(ctx, a);
    ctx.io.err('Initiating deployment\nDeploying from local path: ' + a.src_path + '\n');
    let files = readPackage(ctx, a.src_path, a.type);
    if (a.type === 'static') files = { ...(site.data?.content?.files ?? {}), [a.target_path ?? Object.keys(files)[0]]: Object.values(files)[0] };
    const r = await deployContent(site.id, files, { principal: ctx.principal, deployer: 'OneDeploy', message: 'OneDeploy' });
    ctx.io.err(`Polling the status of sync deployment. Start Time: ${r.start_time} UTC\nStatus: Build successful. Time: 4(s)\nStatus: Site started successfully. Time: 6(s)\nDeployment has completed successfully\nYou can visit your app at: https://${site.properties.defaultHostName}\n`);
    warnRiskyPackage(ctx, files);
    return r;
  },
});

/** Consejo del simulador (Azure no avisa): el paquete lleva ficheros que nunca deberían llegar a producción. */
function warnRiskyPackage(ctx: AzCtx, files: Record<string, string>) {
  const risky = riskyFiles(Object.keys(files)).filter((x) => x.kind === 'secreto');
  if (!risky.length) return;
  hint(ctx.io, `El paquete incluía ${risky.map((x) => `${x.path} (${x.why})`).join(', ')}. App Service no filtra nada: ahora está en /home/site/wwwroot. Excluye esos ficheros del zip (zip -r app.zip . -x ".env"), revisa el paquete con unzip -l y pon la configuración en App Settings o Key Vault. Guía completa: Academia → Guía de ficheros.`);
}

register({
  path: 'webapp deployment source config-zip',
  summary: 'Spread a zip (Kudu ZipDeploy).',
  args: [...siteArgs, slotArg, { name: 'src', opts: ['--src'], help: 'Zip path.', required: true }, { name: 'timeout', opts: ['--timeout', '-t'], help: 'Maximum time.', type: 'int' }],
  longRunning: true,
  async run(a, ctx) {
    const site = siteArg(ctx, a);
    ctx.io.err(`Getting scm site credentials for zip deployment\nStarting zip deployment. This operation can take a while to complete ...\n`);
    const files = readPackage(ctx, a.src, 'zip');
    const r = await deployContent(site.id, files, { principal: ctx.principal, deployer: 'ZipDeploy', message: 'Created via a push deployment' });
    ctx.io.err(`Deployment endpoint responded with status code 202\n`);
    warnRiskyPackage(ctx, files);
    return r;
  },
});

register({
  path: 'webapp deployment list-publishing-profiles',
  summary: 'Get the publication profiles.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    authorize(ctx.principal, `${site.type}/publishxml/action`, site.id);
    return [{ profileName: `${site.name} - Web Deploy`, publishMethod: 'MSDeploy', publishUrl: `${site.name}.scm.azurewebsites.net:443`, userName: `$${site.name}`, userPWD: '***', destinationAppUrl: `https://${site.properties.defaultHostName}` }];
  },
});

register({
  path: 'webapp up',
  summary: 'Create (if needed) group, plan and app, and deploy the current directory in one step.',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'App name.' }, A.rg(false), { name: 'plan', opts: ['--plan', '-p'], help: 'Plan name.' }, A.location(), { name: 'sku', opts: ['--sku'], help: 'Fare plan.', default: 'B1' }, { name: 'runtime', opts: ['--runtime', '-r'], help: 'Runtime (detected if not indicated).' }, { name: 'os_type', opts: ['--os-type'], help: 'Operating system.', choices: ['Linux', 'Windows'], default: 'Linux' }, { name: 'html', opts: ['--html'], help: 'Spreads as static site HTML.', type: 'bool' }, { name: 'dryrun', opts: ['--dryrun'], help: 'Just show what I\'d do.', type: 'bool' }],
  longRunning: true,
  async run(a, ctx) {
    const files = ctx.sess.fs.snapshot(ctx.sess.cwd, (rel) => rel.startsWith('.git') || rel.startsWith('node_modules/'));
    if (!Object.keys(files).length) throw cliError('Could not auto-detect the runtime stack of your app. Use --runtime or run the command inside your project folder.');
    let runtime = a.runtime;
    if (!runtime) runtime = files['package.json'] ? 'NODE:20-lts' : files['requirements.txt'] || Object.keys(files).some((f) => f.endsWith('.py')) ? 'PYTHON:3.12' : a.html || Object.keys(files).some((f) => f.endsWith('.html')) ? 'PHP:8.3' : undefined;
    if (!runtime) throw cliError('Could not auto-detect the runtime stack of your app.\nHINT: Test command `az webapp up --runtime "NODE:20-lts"` to specify the runtime.');
    const name = a.name ?? `${ctx.sess.user}-app-${Math.floor(Math.random() * 9000 + 1000)}`;
    const loc = findLocation(a.location ?? ctx.sess.az.defaults.location ?? 'westeurope')?.name ?? 'westeurope';
    const rgName = a.resource_group ?? `${ctx.sess.user}_rg_${a.os_type.toLowerCase()}_${loc}`;
    const planName = a.plan ?? `${ctx.sess.user}_asp_${a.os_type.toLowerCase()}_${loc}_${Math.floor(Math.random() * 9000 + 1000)}`;
    const summary = { URL: `http://${name}.azurewebsites.net`, appserviceplan: planName, location: loc, name, os: a.os_type, resourcegroup: rgName, runtime_version: runtime, runtime_version_detected: '-', sku: a.sku, src_path: `//${ctx.sess.cwd}` };
    if (a.dryrun) return summary;
    if (!findRg(ctx.subscriptionId, rgName)) {
      ctx.io.err(`Creating Resource group '${rgName}' ...\n`);
      createResourceGroup(rgName, loc, undefined, op(ctx));
    }
    let plan = findResource(resourceId(ctx.subscriptionId, rgName, T_PLAN, planName));
    if (!plan) {
      ctx.io.err(`Creating AppServicePlan '${planName}' ...\n`);
      plan = await putResource({ type: T_PLAN, name: planName, location: loc, kind: 'linux', sku: { name: a.sku }, properties: { reserved: a.os_type === 'Linux' } }, rgName, op(ctx));
    }
    let site = findResource(resourceId(ctx.subscriptionId, rgName, T_SITE, name));
    if (!site) {
      ctx.io.err(`Creating webapp '${name}' ...\n`);
      site = await putResource({ type: T_SITE, name, location: loc, properties: { serverFarmId: plan.id, siteConfig: { linuxFxVersion: findRuntime(runtime)?.fx } } }, rgName, op(ctx));
    }
    ctx.io.err(`Configuring default logging for the app, if not already enabled\nCreating zip with contents of dir ${ctx.sess.cwd} ...\nGetting scm site credentials for zip deployment\nStarting zip deployment. This operation can take a while to complete ...\n`);
    setAppSettings(site.id, { SCM_DO_BUILD_DURING_DEPLOYMENT: 'True' }, {}, ctx.principal);
    await deployContent(site.id, files, { principal: ctx.principal, deployer: 'ZipDeploy', message: 'az webapp up' });
    ctx.io.err(`Deployment endpoint responded with status code 202\nYou can launch the app at http://${name}.azurewebsites.net\nSetting 'az webapp up' default arguments for current directory. Manage defaults with 'az configure --scope local'\n`);
    ctx.sess.az.defaults.web = name;
    ctx.sess.az.defaults.group = rgName;
    ctx.sess.az.persist();
    return summary;
  },
});

// ---------------------------------------------------------------- ranuras

register({
  path: 'webapp deployment slot create',
  summary: 'Creates an implementation slot (requires standard plan or higher).',
  args: [...siteArgs, { name: 'slot', opts: ['--slot', '-s'], help: 'Slot name, e.g. tagging.', required: true }, { name: 'configuration_source', opts: ['--configuration-source'], help: 'Copy the settings of this app or slot.' }],
  examples: [{ title: 'Create slot tagging by copying the settings.', cmd: 'az webapp deployment slot create -g rg-lab -n app-lab --slot staging --configuration-source app-lab' }],
  table: siteTable,
  longRunning: true,
  async run(a, ctx) {
    const site = getRes(ctx, a, T_SITE);
    const source = a.configuration_source ? (ciEq(a.configuration_source, site.name) ? site : slotsOf(site, getState()).find((x) => ciEq(x.name.split('/')[1], a.configuration_source))) : undefined;
    const settings = source ? (source.properties.siteConfig.appSettings ?? []).filter((x: any) => !(source.data?.stickySettings ?? []).includes(x.name)) : [];
    const slot = await putResource({ type: T_SLOT, name: `${site.name}/${a.slot}`, location: site.location, tags: site.tags, kind: site.kind, properties: { serverFarmId: site.properties.serverFarmId, siteConfig: { linuxFxVersion: site.properties.siteConfig.linuxFxVersion, appSettings: settings } } }, site.resourceGroup, op(ctx));
    return siteJson(slot);
  },
});

register({
  path: 'webapp deployment slot list',
  summary: 'Lists slots from an app.',
  args: siteArgs,
  table: siteTable,
  run(a, ctx) {
    return slotsOf(getRes(ctx, a, T_SITE), getState()).map(siteJson);
  },
});

register({
  path: 'webapp deployment slot delete',
  summary: 'Removes a slot.',
  args: [...siteArgs, { name: 'slot', opts: ['--slot', '-s'], help: 'Ranura.', required: true }],
  async run(a, ctx) {
    await deleteResource(siteArg(ctx, a).id, op(ctx));
    return undefined;
  },
});

register({
  path: 'webapp deployment slot swap',
  summary: 'Swap two slots (e.g. tagging → production) without downtime.',
  args: [...siteArgs, { name: 'slot', opts: ['--slot', '-s'], help: 'Slot of origin.', required: true }, { name: 'target_slot', opts: ['--target-slot'], help: 'Target slot.', default: 'production' }, { name: 'action', opts: ['--action'], help: 'Action.', choices: ['swap', 'preview', 'reset'], default: 'swap' }],
  examples: [{ title: 'Promote tagging to production.', cmd: 'az webapp deployment slot swap -g rg-lab -n app-lab --slot staging --target-slot production' }],
  longRunning: true,
  async run(a, ctx) {
    const site = getRes(ctx, a, T_SITE);
    if (a.action !== 'swap') {
      ctx.warn('The simulator performs the exchange directly (non-implemented preview/reset).');
    }
    await swapSlots(site.id, a.slot, a.target_slot, ctx.principal);
    return undefined;
  },
});

register({
  path: 'webapp traffic-routing set',
  summary: 'Send a percentage of the production traffic to other slots (production tests / canary).',
  args: [...siteArgs, { name: 'distribution', opts: ['--distribution', '-d'], help: 'Pares ranura=porcentaje, p. ej. staging=20.', type: 'kv', required: true }],
  run(a, ctx) {
    const site = getRes(ctx, a, T_SITE);
    const dist: Record<string, number> = {};
    for (const [k, v] of Object.entries<string>(a.distribution)) {
      if (!slotsOf(site, getState()).some((x) => ciEq(x.name.split('/')[1], k))) throw new ArmError('NotFound', `Slot '${k}' not found.`, 404);
      dist[k] = Number(v);
    }
    if (Object.values(dist).reduce((x, y) => x + y, 0) > 100) throw cliError('The sum of percentages cannot exceed 100.');
    site.data!.routing = dist;
    changed();
    return Object.entries(dist).map(([name, reroutePercentage]) => ({ actionHostName: `${site.name}-${name}.azurewebsites.net`, name, reroutePercentage }));
  },
});

register({
  path: 'webapp traffic-routing clear',
  summary: 'Send all traffic to production.',
  args: siteArgs,
  run(a, ctx) {
    const site = getRes(ctx, a, T_SITE);
    site.data!.routing = {};
    changed();
    return [];
  },
});

// ---------------------------------------------------------------- logs e identidad

register({
  path: 'webapp log tail',
  summary: 'Shows the application logs live (Ctrl+C to exit).',
  args: [...siteArgs, slotArg],
  async run(a, ctx) {
    const site = siteArg(ctx, a);
    authorize(ctx.principal, `${site.type}/read`, site.id);
    ctx.io.out(`${nowIso()}  Welcome, you are now connected to log-streaming service.\n`);
    let seen = Math.max(0, (site.data?.logs ?? []).length - 15);
    for (;;) {
      const logs: string[] = getSite(site.id).data?.logs ?? [];
      for (; seen < logs.length; seen++) ctx.io.out(logs[seen] + '\n');
      await delay(800, ctx.io);
    }
  },
});

register({
  path: 'webapp log config',
  summary: 'Set up the application and web server log.',
  args: [...siteArgs, slotArg, { name: 'application_logging', opts: ['--application-logging'], help: 'Application log.', choices: ['azureblobstorage', 'filesystem', 'off'] }, { name: 'web_server_logging', opts: ['--web-server-logging'], help: 'Web server log.', choices: ['filesystem', 'off'] }, { name: 'level', opts: ['--level'], help: 'Nivel.', choices: ['error', 'warning', 'information', 'verbose'] }, { name: 'docker_container_logging', opts: ['--docker-container-logging'], help: 'Container log.', choices: ['filesystem', 'off'] }],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    site.data!.logConfig = { application: a.application_logging, webServer: a.web_server_logging, level: a.level };
    changed();
    return { applicationLogs: { fileSystem: { level: a.level ?? 'Information' } }, httpLogs: { fileSystem: { enabled: a.web_server_logging === 'filesystem', retentionInDays: 3, retentionInMb: 100 } }, id: `${site.id}/config/logs`, name: 'logs' };
  },
});

register({
  path: 'webapp identity assign',
  summary: 'Assigns a managed identity to the web application.',
  args: [...siteArgs, slotArg, { name: 'role', opts: ['--role'], help: 'Role to assign.' }, { name: 'scope', opts: ['--scope'], help: 'Role area.' }, { name: 'identities', opts: ['--identities'], help: 'Identities ([system] or IDs of user-assigned identities).', type: 'list' }],
  examples: [{ title: 'Enable identity and give access to Key Vault secrets.', cmd: 'az webapp identity assign -g rg-lab -n app-lab --role "Key Vault Secrets User" --scope $(az keyvault show -n kv-lab --query id -o tsv)' }],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    const userIds = (a.identities ?? []).filter((x: string) => x !== '[system]');
    patchResource(site.id, (r) => {
      const req: any = { type: userIds.length && (a.identities ?? []).includes('[system]') ? 'SystemAssigned, UserAssigned' : userIds.length ? 'UserAssigned' : 'SystemAssigned', userAssignedIdentities: Object.fromEntries(userIds.map((id: string) => [id, {}])) };
      r.identity = resolveIdentity(getState(), req, r.identity, r.name, r.id);
    }, { principal: ctx.principal, opName: 'Assign Managed Identity' });
    if (a.role && a.scope && site.identity?.principalId) createRoleAssignment({ assignee: site.identity.principalId, role: a.role, scope: a.scope }, ctx.principal);
    return { principalId: site.identity?.principalId ?? null, tenantId: site.identity?.tenantId ?? null, type: site.identity?.type, userAssignedIdentities: site.identity?.userAssignedIdentities ?? null };
  },
});

register({
  path: 'webapp identity show',
  summary: 'Shows the managed identity.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    return site.identity ? { principalId: site.identity.principalId ?? null, tenantId: site.identity.tenantId ?? null, type: site.identity.type, userAssignedIdentities: site.identity.userAssignedIdentities ?? null } : undefined;
  },
});

register({
  path: 'webapp identity remove',
  summary: 'Remove the managed identity.',
  args: [...siteArgs, slotArg],
  run(a, ctx) {
    const site = siteArg(ctx, a);
    patchResource(site.id, (r) => (r.identity = resolveIdentity(getState(), { type: 'None' }, r.identity, r.name, r.id)), { principal: ctx.principal });
    return undefined;
  },
});

// ---------------------------------------------------------------- functionapp

register({
  path: 'functionapp create',
  summary: 'Creates a function application.',
  args: [
    A.rg(),
    A.name('Nombre de la aplicación de funciones (único en Azure).'),
    { name: 'storage_account', opts: ['--storage-account', '-s'], help: 'Storage account (mandatory for Functions).', required: true },
    { name: 'consumption_plan_location', opts: ['--consumption-plan-location', '-c'], help: 'Region of the consumption plan (it is created automatically).' },
    { name: 'flexconsumption_location', opts: ['--flexconsumption-location'], help: 'Flex Consumption plan region.' },
    { name: 'plan', opts: ['--plan', '-p'], help: 'Existing plan (Premium or dedicated).' },
    { name: 'runtime', opts: ['--runtime'], help: 'Runtime.', choices: ['node', 'python', 'dotnet-isolated', 'java', 'powershell', 'custom'] },
    { name: 'runtime_version', opts: ['--runtime-version'], help: 'Runtime version.' },
    { name: 'functions_version', opts: ['--functions-version'], help: 'Functions version.', default: '4' },
    { name: 'os_type', opts: ['--os-type'], help: 'Operating system.', choices: ['Linux', 'Windows'], default: 'Linux' },
    { name: 'assign_identity', opts: ['--assign-identity'], help: 'Enable a system-assigned managed identity. The default value is [system].', type: 'list', implicitItem: '[system]' },
    A.tags(),
  ],
  examples: [{ title: 'Function consumer app in Node.', cmd: 'az functionapp create -g rg-lab -n func-lab-ana --storage-account stlabana --consumption-plan-location westeurope --runtime node --runtime-version 20 --functions-version 4' }],
  table: siteTable,
  longRunning: true,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const st = getState().resources.find((r) => ciEq(r.type, 'Microsoft.Storage/storageAccounts') && ciEq(r.name, a.storage_account) && r.subscriptionId === ctx.subscriptionId);
    if (!st) throw new ArmError('ResourceNotFound', `Storage account '${a.storage_account}' not found.`, 404, 'Azure Functions necesita una cuenta de almacenamiento: créala antes con az storage account create.');
    let pid: string;
    const loc = a.consumption_plan_location ?? a.flexconsumption_location;
    if (a.plan) pid = planId(ctx, a.plan, rg.name);
    else if (loc) {
      const l = findLocation(loc);
      if (!l) throw cliError(`Location '${loc}' is invalid.`);
      const name = `${l.displayName.replace(/\s/g, '')}${a.os_type === 'Linux' ? 'Linux' : ''}DynamicPlan`;
      const existing = findResource(resourceId(ctx.subscriptionId, rg.name, T_PLAN, name));
      pid = existing?.id ?? (await putResource({ type: T_PLAN, name, location: l.name, kind: a.os_type === 'Linux' ? 'functionapp,linux' : 'functionapp', sku: { name: a.flexconsumption_location ? 'EP1' : 'Y1' }, properties: { reserved: a.os_type === 'Linux' } }, rg.name, op(ctx))).id;
    } else throw cliError('use error: --plan NAME_OR_ID | --consumption-plan-location LOCATION | --flexconsumption-location LOCATION', undefined, true);
    const plan = findResource(pid)!;
    const rt = a.runtime ?? 'node';
    const fxMap: Record<string, string> = { node: `NODE|${a.runtime_version ?? '20'}`, python: `PYTHON|${a.runtime_version ?? '3.11'}`, 'dotnet-isolated': `DOTNET-ISOLATED|${a.runtime_version ?? '8.0'}`, java: `JAVA|${a.runtime_version ?? '17'}`, powershell: `POWERSHELL|${a.runtime_version ?? '7.4'}`, custom: '' };
    const key = st.data?.keys?.[0]?.value ?? '';
    const site = await putResource(
      {
        type: T_SITE,
        name: a.name,
        location: plan.location,
        tags: a.tags,
        kind: a.os_type === 'Linux' ? 'functionapp,linux' : 'functionapp',
        identity: a.assign_identity ? { type: 'SystemAssigned' } : undefined,
        properties: {
          serverFarmId: pid,
          siteConfig: {
            linuxFxVersion: '',
            alwaysOn: false,
            appSettings: [
              { name: 'FUNCTIONS_EXTENSION_VERSION', value: `~${a.functions_version}` },
              { name: 'FUNCTIONS_WORKER_RUNTIME', value: rt },
              { name: 'AzureWebJobsStorage', value: `DefaultEndpointsProtocol=https;EndpointSuffix=core.windows.net;AccountName=${st.name};AccountKey=${key}` },
            ],
          },
        },
      },
      rg.name,
      op(ctx),
    );
    site.data!.functionsRuntime = fxMap[rt];
    ctx.warn(`Application Insights "${a.name}" was not created automatically in the simulator. You can create it with: az monitor app-insights component create`);
    return siteJson(site);
  },
});

register({
  path: 'functionapp list',
  summary: 'Lists the applications of functions.',
  args: [A.rg(false)],
  table: siteTable,
  run: (a, ctx) => listInSub(ctx, T_SITE, a.resource_group).filter((s) => String(s.kind).includes('functionapp')).map(siteJson),
});

register({
  path: 'functionapp show',
  summary: 'Displays a function application.',
  args: siteArgs,
  run: (a, ctx) => siteJson(getRes(ctx, a, T_SITE)),
});

register({
  path: 'functionapp delete',
  summary: 'Removes a function application.',
  args: siteArgs,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_SITE).id, op(ctx));
    return undefined;
  },
});

register({
  path: 'functionapp config appsettings set',
  summary: 'Sets the function application settings.',
  args: [...siteArgs, { name: 'settings', opts: ['--settings'], help: 'Pares CLAVE=VALOR.', type: 'kv', required: true }],
  run(a, ctx) {
    return setAppSettings(getRes(ctx, a, T_SITE).id, a.settings, {}, ctx.principal);
  },
});

register({
  path: 'functionapp config appsettings list',
  summary: 'Lists the function application settings.',
  args: siteArgs,
  table: (r: any[]) => r.map((x) => ({ Name: x.name, Value: x.value, SlotSetting: x.slotSetting })),
  run: (a, ctx) => appSettingsList(getRes(ctx, a, T_SITE)),
});

register({
  path: 'functionapp deployment source config-zip',
  summary: 'Deploy a zip in the application of functions.',
  args: [...siteArgs, { name: 'src', opts: ['--src'], help: 'Zip path.', required: true }, { name: 'build_remote', opts: ['--build-remote'], help: 'Remote compilation.', type: 'bool' }],
  longRunning: true,
  async run(a, ctx) {
    const site = getRes(ctx, a, T_SITE);
    return deployContent(site.id, readPackage(ctx, a.src, 'zip'), { principal: ctx.principal, deployer: 'ZipDeploy' });
  },
});

register({
  path: 'functionapp start',
  summary: 'Starts the application of functions.',
  args: siteArgs,
  async run(a, ctx) {
    await setSiteState(getRes(ctx, a, T_SITE).id, 'Running', ctx.principal);
    return undefined;
  },
});

register({
  path: 'functionapp stop',
  summary: 'It stops the application of functions.',
  args: siteArgs,
  async run(a, ctx) {
    await setSiteState(getRes(ctx, a, T_SITE).id, 'Stopped', ctx.principal);
    return undefined;
  },
});
