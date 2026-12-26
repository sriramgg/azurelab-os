import { describe, it, expect } from 'vitest';
import { LEVEL1, LEVEL2 } from '../src/ui/academy/content/l01-02';
import { LEVEL12, LEVEL13 } from '../src/ui/academy/content/l12-13';
import { CheckCtx } from '../src/ui/academy/checks';
import type { CloudState, ResourceGroup, ActivityLogEntry } from '../src/engine/types';

const steps=LEVEL1.exercises[0].steps;
const id='/subscriptions/lab/resourceGroups/rg-nivel1';
function context(tags:Record<string,string>, location='westeurope', status:ActivityLogEntry['status']='Succeeded') {
  const group:ResourceGroup={id,name:'rg-nivel1',subscriptionId:'lab',location,tags,provisioningState:'Succeeded',createdAt:''};
  const entry={resourceId:id,status};
  return new CheckCtx(0,{resourceGroups:[group],activityLog:[entry]} as unknown as CloudState);
}
describe('Level 1 English guidance and existing saves',()=>{
  it('accepts English and legacy tags without modifying saved data',()=>{
    const examples: Record<string,string>[] = [{environment:'learning'},{entorno:'aprendizaje'}];
    for (const tags of examples) {
      const c=context(tags);
      expect(steps.every(step=>step.check(c)===true)).toBe(true);
      expect(c.rg('rg-nivel1')?.tags).toEqual(tags);
    }
  });
  it('rejects a mismatched explicit English tag and wrong region',()=>{
    expect(steps[1].check(context({environment:'production',entorno:'aprendizaje'}))).not.toBe(true);
    expect(steps[1].check(context({environment:'learning'},'eastus'))).not.toBe(true);
  });
  it('does not credit unsuccessful activity or a different subscription',()=>{
    expect(steps[2].check(context({environment:'learning'},'westeurope','Failed'))).toBe(false);
    const c=context({environment:'learning'});
    c.s.activityLog[0].resourceId='/subscriptions/other/resourceGroups/rg-nivel1';
    expect(steps[2].check(c)).toBe(false);
  });
});

describe('English tag and file names in later levels',()=>{
  it('accepts old and new Level 2 script names and tags',()=>{
    const ex=LEVEL2.exercises.find(e=>e.id==='e2-script')!;
    for (const [file,tag] of [['scripts/create-rg.sh','createdBy'],['scripts/crear-rg.sh','creadoPor']]) {
      const c=context({[tag]:'script'});
      c.s.resourceGroups[0].name='rg-script';
      c.file=(name)=>name===file?'#!/bin/bash\nset -e\naz group create -n $RG --tags '+tag+'=script':null;
      c.ran=(pattern)=>pattern.test(file);
      expect(ex.steps.find(s=>s.id==='file')!.check(c)).toBe(true);
      expect(ex.steps.find(s=>s.id==='tags')!.check(c)).toBe(true);
      expect(ex.steps.find(s=>s.id==='run')!.check(c)).toBe(true);
    }
  });
  it('accepts equivalent tags for established and new cost and final labs',()=>{
    const cost=LEVEL12.exercises.flatMap(e=>e.steps).find(s=>s.id==='tag')!;
    const costExamples: Record<string,string>[]=[{costCenter:'it-operations'},{centroCoste:'it-operaciones'}];
    for (const tags of costExamples) {
      const c=context(tags); c.s.resourceGroups[0].name='rg-nivel12';
      expect(cost.check(c)).toBe(true);
    }
    const final=LEVEL13.exercises.find(e=>e.id==='e13-plataforma')!.steps[0];
    const finalExamples: Record<string,string>[]=[{project:'cloud-shop',owner:'learner'},{proyecto:'tienda-nube',propietario:'learner'}];
    for(const tags of finalExamples) {
      const c=context(tags); c.s.resourceGroups[0].name='rg-final';
      expect(final.check(c)).toBe(true);
    }
  });
});
