import { beforeEach, describe, it, expect } from 'vitest';
import '../src/engine/providers';
import { getState } from '../src/engine/store';
import type { Resource } from '../src/engine/types';
import {
  applyObject, createDeployment, deleteObject, deploymentPods, exposeDeployment, ingressHttp,
  kubeOf, probeService, refreshKube, rolloutUndo, scaleDeployment, serviceEndpoints, serviceHttp,
  setImage, syncNodes, readyPod, updateChecks, autoscale, type KubeState,
} from '../src/engine/services/kube';

let cluster: Resource;
let k: KubeState;
function advance() {
  for (let i=0;i<4;i++) {
    for (const p of k.pods) {
      p.nextTransition = 0;
      if (p.deleteAt) p.deleteAt = 1;
    }
    refreshKube(cluster);
  }
}
function service(name='web', targetPort: number|string=80, type='ClusterIP', nodePort?:number) {
  return {kind:'Service', metadata:{name}, spec:{type,selector:{app:'web'},ports:[{name:'http',port:8080,targetPort,nodePort}]}};
}
function ingress(name: string, path: string, pathType='Prefix', backend='web') {
  return {kind:'Ingress',metadata:{name},spec:{rules:[{host:'web.lab',http:{paths:[
    {path,pathType,backend:{service:{name:backend,port:{name:'http'}}}},
  ]}}]}};
}
beforeEach(() => {
  cluster = {
    createdAt:new Date().toISOString(), id:'lab-cluster', name:'lab', subscriptionId:getState().subscriptions[0].id, resourceGroup:'lab',
    type:'Microsoft.ContainerService/managedClusters', location:'centralindia', data:{}, tags:{},
    properties:{nodeResourceGroup:'mc-lab',provisioningState:'Succeeded',powerState:{code:'Running'}},
  };
  k=kubeOf(cluster);
  syncNodes(k,cluster.id,[{name:'pool',count:1}],'1.32.6');
  applyObject(cluster,{kind:'Namespace',metadata:{name:'dev'}});
  createDeployment(cluster,'web','nginx',1,'default',80);
  advance();
});

describe('AKS workload reconciliation', () => {
  it('isolates matching ReplicaSet names during rollout and deletion', () => {
    createDeployment(cluster,'web','nginx',1,'dev',80);
    advance();
    const dev=k.deployments[1];
    const pod=deploymentPods(k,dev)[0];
    expect(k.replicasets[0].meta.name).toBe(k.replicasets[1].meta.name);
    setImage(cluster,'web','*','httpd');
    advance();
    expect(pod.status).toBe('Running');
    rolloutUndo(cluster,'web');
    advance();
    deleteObject(cluster,'deploy','web');
    expect(deploymentPods(k,dev)).toEqual([pod]);
    expect(pod.status).toBe('Running');
    expect(k.replicasets).toHaveLength(1);
  });
  it('keeps the last working revision available after a failed image pull', () => {
    setImage(cluster,'web','*','missing-lab-image');
    advance();
    expect(deploymentPods(k,k.deployments[0],true)[0].pullError).toBeTruthy();
    expect(deploymentPods(k,k.deployments[0]).some(p=>p.status==='Running')).toBe(true);
    setImage(cluster,'web','*','nginx');
    advance();
    expect(k.deployments[0].revision).toBe(3);
    expect(deploymentPods(k,k.deployments[0],true)[0].status).toBe('Running');
  });
  it('rejects duplicate create and invalid inputs without changing the existing deployment', () => {
    expect(()=>createDeployment(cluster,'web','httpd')).toThrow(/AlreadyExists/);
    for(const n of [-1,1.5,NaN,Infinity,101]) expect(()=>scaleDeployment(cluster,'web',n)).toThrow();
    expect(()=>applyObject(cluster,{kind:'Pod',metadata:{name:'empty'}})).toThrow();
    expect(k.deployments[0].replicas).toBe(1);
    expect(k.deployments[0].template.containers[0].image).toBe('nginx');
  });
  it('keeps node addresses unique when an earlier pool grows', () => {
    for (const count of [1,3]) syncNodes(k,cluster.id,[{name:'pool',count},{name:'apps',count:2}],'1.32.6');
    expect(new Set(k.nodes.map(n=>n.internalIP)).size).toBe(5);
  });
});

describe('Kubernetes routing', () => {
  it('resolves named TCP targets and stops routing when scaled to zero', () => {
    applyObject(cluster,{kind:'Pod',metadata:{name:'named', labels:{app:'named'}},spec:{containers:[
      {name:'nginx', image:'nginx',ports:[{name:'server',containerPort:80}]},
    ]}});
    advance();
    const manifest=service('named','server');
    manifest.spec.selector.app='named';
    applyObject(cluster,manifest);
    const svc=k.services.at(-1)!;
    expect(serviceEndpoints(k,svc,svc.ports[0])[0].target).toBe(80);
    expect(probeService(cluster,svc,8080,'/').response?.status).toBe(200);
    exposeDeployment(cluster,'web','ClusterIP',80,80);
    scaleDeployment(cluster,'web',0);
    expect(probeService(cluster,k.services.at(-1)!,80,'/').error).toMatch(/No ready/);
  });
  it('diagnoses port mismatches, preserves service IP on edit and blocks stopped clusters', () => {
    applyObject(cluster,service('web',8080));
    const svc=k.services.at(-1)!;
    const ip=svc.clusterIP;
    expect(probeService(cluster,svc,8080,'/').error).toMatch(/listens on 80/);
    applyObject(cluster,service());
    expect(svc.clusterIP).toBe(ip);
    expect(probeService(cluster,svc,8080,'/').response?.status).toBe(200);
    cluster.properties.powerState.code='Stopped';
    expect(probeService(cluster,svc,8080,'/').error).toMatch(/Start/);
  });
  it('prevents invalid ports, duplicate NodePorts and duplicate expose', () => {
    for(const target of [0,65536,-1,1.5]) expect(()=>applyObject(cluster,service('web',target))).toThrow();
    applyObject(cluster,service('web',80,'NodePort',30001));
    expect(()=>applyObject(cluster,service('other',80,'NodePort',30001),'dev')).toThrow();
    expect(()=>exposeDeployment(cluster,'web','ClusterIP',81,81)).toThrow(/AlreadyExists/);
    expect(k.services.at(-1)?.ports[0].nodePort).toBe(30001);
  });
  it('selects the longest matching path, with Exact before Prefix and no partial segments', () => {
    applyObject(cluster,service());
    applyObject(cluster,ingress('prefix','/api'));
    applyObject(cluster,ingress('exact','/api','Exact'));
    applyObject(cluster,ingress('deep','/api/v2'));
    const get=(path:string)=>ingressHttp(cluster,'default','WEB.lab',path);
    expect(get('/api?query=1').route).toMatch(/^exact /);
    expect(get('/api/abc').route).toMatch(/^prefix /);
    expect(get('/api/v2/a').route).toMatch(/^deep /);
    expect(get('/apis').error).toMatch(/No matching/);
    expect(ingressHttp(cluster,'dev','web.lab','/api').error).toMatch(/No matching/);
    deleteObject(cluster,'ing','exact');
    expect(get('/api').route).toMatch(/^prefix /);
  });
  it('removes only the selected namespace and its dependent objects', () => {
    for(const ns of ['dev','default']) {
      applyObject(cluster,ingress('route','/'),ns);
      applyObject(cluster,{kind:'HorizontalPodAutoscaler',metadata:{name:'autoscale'},spec:{scaleTargetRef:{name:'web'}}},ns);
      applyObject(cluster,service(),ns);
    }
    deleteObject(cluster,'ns','dev');
    expect(k.ingresses).toHaveLength(1);
    expect(k.hpas).toHaveLength(1);
    expect(ingressHttp(cluster,'default','web.lab','/').response?.status).toBe(200);
  });
  it('releases a generated IP without deleting unrelated resources', () => {
    const state=getState();
    const resources=state.resources.slice();
    const groups=state.resourceGroups.slice();
    try {
      state.resources.push(cluster);
      state.resourceGroups.push({name:'mc-lab',subscriptionId:cluster.subscriptionId,location:cluster.location} as typeof groups[number]);
      applyObject(cluster,service('web',80,'LoadBalancer'));
      const svc=k.services.at(-1)!;
      svc.externalReadyAt=1;
      advance();
      expect(serviceHttp(svc.externalIP!,8080,'/').response?.status).toBe(200);
      expect(state.resources.some(r=>r.properties.ipAddress===svc.externalIP)).toBe(true);
      applyObject(cluster,service());
      expect(state.resources).toEqual([...resources,cluster]);
    } finally {
      state.resources=resources;
      state.resourceGroups=groups;
    }
  });
});

describe('AKS autoscaling and probe failures',()=>{
  it('scales with load, enforces bounds and respects manual shutdown',()=>{
    const d=k.deployments[0];
    const load=(value:number)=>{
      autoscale(cluster,d,1,5,60,value);
      advance();
      return deploymentPods(k,d,true).filter(readyPod).length;
    };
    expect(load(240)).toBe(4);
    expect(load(900)).toBe(5);
    expect(load(0)).toBe(1);
    expect(()=>autoscale(cluster,d,6,5,60,50)).toThrow();
    scaleDeployment(cluster,'web',0,'default');
    expect(load(240)).toBe(0);
  });
  it('keeps healthy pods serving during a failed rollout and restarts after three failures',()=>{
    const d=k.deployments[0];
    updateChecks(cluster,d,80,'/missing','/');
    advance();
    expect(deploymentPods(k,d,true).filter(readyPod)).toHaveLength(0);
    expect(deploymentPods(k,d).filter(readyPod)).toHaveLength(1);
    updateChecks(cluster,d,80,'/','/bad');
    advance();
    const p=deploymentPods(k,d,true)[0];
    expect(readyPod(p)).toBe(true);
    expect(p.checks?.liveness?.failures).toBe(1);
    for(let i=0;i<2;i++) {
      p.checks!.liveness!.next=0;
      refreshKube(cluster);
    }
    expect(p.restarts).toBe(1);
    expect(readyPod(p)).toBe(false);
    expect(()=>updateChecks(cluster,d,80,'relative','/')).toThrow();
    updateChecks(cluster,d,80,'/','/');
    advance();
    expect(deploymentPods(k,d,true).filter(readyPod)).toHaveLength(1);
  });
});

it('configures HTTP probe timing and leaves the template unchanged on invalid input', () => {
  const d=k.deployments[0];
  updateChecks(cluster,d,80,'/','/bad',8,4,12,2);
  expect(d.template.containers[0].livenessProbe).toMatchObject({periodSeconds:12,failureThreshold:2});
  expect(d.template.containers[0].readinessProbe).toMatchObject({periodSeconds:8,failureThreshold:4});
  const snapshot=structuredClone(d.template);
  for(const [period, threshold] of [[0,2],[301,2],[5,0],[5,11],[1.5,2]]) {
    expect(()=>updateChecks(cluster,d,80,'/','/',period,threshold)).toThrow(/Probe period/);
    expect(d.template).toEqual(snapshot);
  }
  expect(()=>updateChecks(cluster,d,80,'/','/',8,4,301,2)).toThrow(/Probe period/);
  expect(d.template).toEqual(snapshot);
  advance();
  const pod=deploymentPods(k,d,true)[0];
  expect(pod.checks?.liveness?.failures).toBe(1);
  pod.checks!.liveness!.next=0;
  refreshKube(cluster);
  expect(pod.restarts).toBe(1);
});
