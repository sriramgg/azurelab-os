import { registerProvider, baseResource } from '../registry';
import { ArmError } from '../errors';
import type { CloudState, Resource } from '../types';
import { ciEq, shortHash } from '../util';

export const GATEWAY = 'Microsoft.Network/applicationGateways';
export const FRONT_DOOR = 'Microsoft.Cdn/profiles';
export const LOAD_BALANCER = 'Microsoft.Network/loadBalancers';

export function origins(type:string, subscription:string, s:CloudState) {
  const types = ['Microsoft.Web/sites',LOAD_BALANCER,'Microsoft.ContainerService/managedClusters'];
  if (ciEq(type, FRONT_DOOR)) types.push(GATEWAY);
  if (ciEq(type, GATEWAY)) types.push('Microsoft.Compute/virtualMachines');
  return s.resources.filter(r => ciEq(r.subscriptionId,subscription) && types.some(t=>ciEq(t,r.type))
    && !(ciEq(r.type,LOAD_BALANCER) && r.name === 'kubernetes'));
}

export function validateRoute(type:string, subscription:string, p:Resource['properties'], s:CloudState) {
  const candidates = origins(type,subscription,s);
  if (!p.primary || [p.primary,p.secondary].filter(Boolean).some(id=>!candidates.some(r=>ciEq(r.id,id))))
    throw new ArmError('InvalidOrigin','Select an existing primary origin and, optionally, a different backup.');
  if (ciEq(p.primary,p.secondary)) throw new ArmError('InvalidOrigin','Choose two different origins.');
  for (const path of [p.prefix,p.probe]) {
    if (typeof path !== 'string' || !/^\/(?!\/)[^\s?#]*$/.test(path))
      throw new ArmError('InvalidPath','Use a local path starting with / without a query string or fragment.');
  }
}

for (const [type,label] of [[GATEWAY,'Application Gateway'],[FRONT_DOOR,'Front Door']]) {
  registerProvider({
    type,label,labelPlural:type===GATEWAY?'Application gateways':'Front Door profiles',icon:'network',
    category:'Networking',provisionMs:1600,
    nameRule:{test:n=>/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(n),message:'Use 2 to 63 lowercase letters, digits or internal hyphens.'},
    build(input,ctx) {
      const r=baseResource(input,ctx);
      const domain=type===GATEWAY?'gateway.lab':'frontdoor.lab';
      const props={prefix:'/',probe:'/',...ctx.existing?.properties,...input.properties,
        host:input.name+'-'+shortHash(ctx.id)+'.'+domain};
      validateRoute(type,ctx.subscriptionId,props,ctx.state);
      r.properties=props;
      return r;
    },
    essentials:r=>[['Lab endpoint',r.properties.host],['Path prefix',r.properties.prefix],['Health probe',r.properties.probe]],
  });
}
