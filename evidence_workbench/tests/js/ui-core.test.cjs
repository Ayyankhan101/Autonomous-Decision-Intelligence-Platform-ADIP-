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

const {snapshotRecords,queueRows,incidentHistory}=require('../../v4/ui-core.js');
function snapshotFixture(){
  const d=(incident_id,decision_id,state,priority,assigned_resource_ids=[],decision_time_simulated)=>({incident_id,decision_id,state,priority,assigned_resource_ids,decision_time_simulated});
  return {incidents:{incidents:[{incident_id:'i1',incident_type:'traffic_spike',zone:'north'},{incident_id:'i2',incident_type:'fire',zone:'west'},{incident_id:'i3',incident_type:'flood',zone:'south'}]},resources:{resources:[]},decisions:{decisions:[d('i1','d1','HOLD_FOR_HUMAN','HIGH',[],'2026-01-01T00:00:00Z'),d('i2','d2','AUTO_APPROVED','MEDIUM',['fire-01'],'2026-01-01T00:00:01Z'),d('i1','d3','HOLD_FOR_HUMAN','CRITICAL',[],'2026-01-01T00:00:02Z')]},audit:{entries:[{entry_id:'a1',decision_id:'d1',timestamp:'2026-01-01T00:00:00Z'},{entry_id:'a2',incident_id:'i1'},{entry_id:'a3',decision_id:'d2',timestamp:'2026-01-01T00:00:01Z'}]}};
}
test('snapshot latest records retain existing last-record semantics',()=>{
  const r=snapshotRecords(snapshotFixture());
  assert.equal(r.latest.get('i1').decision_id,'d3');
  assert.equal(r.latest.size,2);
  assert.equal(r.ds.length,3);
});
test('queue filters combine query, priority and state without showing missing decisions',()=>{
  const r=snapshotRecords(snapshotFixture());
  const ids=(...args)=>queueRows(r,...args).map(x=>x.i.incident_id);
  assert.deepEqual(ids('all','','all'),['i1','i2']);
  assert.deepEqual(ids('CRITICAL',' TRAFFIC SPIKE ','held'),['i1']);
  assert.deepEqual(ids('HIGH','','all'),[]);
  assert.deepEqual(ids('all','','assigned'),['i2']);
  assert.deepEqual(ids('all','auto approved','all'),['i2']);
});
test('history links by incident or decision and sorts recorded times',()=>{
  const h=incidentHistory(snapshotFixture(),'i1','all');
  assert.equal(h.ds.length,2);assert.equal(h.audit.length,2);
  assert.deepEqual(h.events.map(x=>x.key),['d:d1','a:a1','d:d3','a:a2']);
});
test('history filters and missing audit data',()=>{
  const s=snapshotFixture();
  assert.deepEqual(incidentHistory(s,'i1','audit').events.map(x=>x.key),['a:a1','a:a2']);
  assert.deepEqual(incidentHistory(s,'i1','decision').events.map(x=>x.key),['d:d1','d:d3']);
  assert.deepEqual(incidentHistory(s,'missing','all').events,[]);
  delete s.audit;
  assert.equal(incidentHistory(s,'i1','all').audit.length,0);
});
test('queue and history selection do not mutate the snapshot',()=>{
  const s=snapshotFixture(),before=JSON.stringify(s);
  queueRows(snapshotRecords(s),'all','','all');
  incidentHistory(s,'i1','all');
  assert.equal(JSON.stringify(s),before);
});
