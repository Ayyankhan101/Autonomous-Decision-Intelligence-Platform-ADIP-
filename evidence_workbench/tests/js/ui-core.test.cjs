const test=require('node:test');
const assert=require('node:assert/strict');
const {themeKey,normalizeTheme,resolveTheme,stateLabel,pct,pathData,sample}=require('../../v4/ui-core.js');
const route=(path,road_minutes=10)=>pathData({resource_id:'fixture',route:{path,road_minutes}});

test('theme defaults, explicit modes and system preference',()=>{
  assert.equal(themeKey,'adip-ui-theme-v1');
  assert.equal(normalizeTheme('invalid'),'system');
  assert.equal(normalizeTheme(null),'system');
  assert.equal(resolveTheme('system',true),'light');
  assert.equal(resolveTheme('system',false),'dark');
  assert.equal(resolveTheme('light',false),'light');
  assert.equal(resolveTheme('dark',true),'dark');
});
test('decision state display preserves policy labels',()=>{
  assert.equal(stateLabel('HOLD_FOR_HUMAN'),'Human review required');
  assert.equal(stateLabel('OVERRIDE_ACTIVE'),'Operator authorized');
  assert.equal(stateLabel('REJECTED_INPUT'),'Input rejected');
  assert.equal(stateLabel('UNKNOWN_STATE'),'UNKNOWN STATE');
  assert.equal(stateLabel(null),'Unavailable');
});
test('percentage formatting preserves zero and missing values',()=>{
  assert.equal(pct(0),'0.0%');
  assert.equal(pct(.4321),'43.2%');
  assert.equal(pct(1),'100.0%');
  assert.equal(pct(undefined),'Unavailable');
});
test('route interpolation starts, advances and completes at the endpoint',()=>{
  const p=route([[0,0],[0,1],[0,2]]);
  assert.deepEqual(sample(p,0),{x:0,z:0,angle:0,done:false});
  assert.deepEqual(sample(p,5),{x:0,z:1,angle:0,done:false});
  assert.deepEqual(sample(p,10),{x:0,z:2,angle:0,done:true});
  assert.deepEqual(sample(p,20),sample(p,10));
});
test('single-point route remains stationary and finite',()=>{
  const p=route([[3,4]],0);
  assert.equal(p.duration,2);
  assert.deepEqual(sample(p,1),{x:3,z:4,angle:0,done:false});
  assert.deepEqual(sample(p,2),{x:3,z:4,angle:0,done:true});
});
test('visual playback duration is bounded, not field ETA',()=>{
  assert.equal(route([[0,0],[1,0]],.1).duration,2);
  assert.equal(route([[0,0],[1,0]],99).duration,45);
});
test('route helpers do not mutate source evidence',()=>{
  const item={resource_id:'fixture',route:{path:[[0,0],[1,1],[2,1]],road_minutes:10}};
  const before=JSON.stringify(item);
  const p=pathData(item);sample(p,4);sample(p,10);
  assert.equal(JSON.stringify(item),before);
});
