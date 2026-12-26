import { describe, it, expect } from 'vitest';
import { LEVEL1 } from '../src/ui/academy/content/l01-02';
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
