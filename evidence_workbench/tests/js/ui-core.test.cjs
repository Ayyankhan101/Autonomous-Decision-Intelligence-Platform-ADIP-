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

const {cube,createVehicleMeshCache,cameraTransition,cameraSample}=require('../../v4/ui-core.js');
const colors={ambulance:[.91,.95,1],fire_truck:[.9,.17,.2],police_unit:[.2,.46,.9],flood_response_unit:[.18,.65,.85],traffic_management_unit:[.98,.66,.14]};
test('procedural cube has finite triangle vertices and correct bounds',()=>{
 const v=[];cube(v,0,0,0,0,0,0,2,3,4,[1,1,1]);assert.equal(v.length,216);assert.ok(v.every(Number.isFinite));
 const axis=k=>v.filter((_,i)=>i%6===k);assert.deepEqual([Math.min(...axis(0)),Math.max(...axis(0))],[-1,1]);assert.deepEqual([Math.min(...axis(1)),Math.max(...axis(1))],[0,3]);assert.deepEqual([Math.min(...axis(2)),Math.max(...axis(2))],[-2,2]);
});
test('five fleet meshes are distinct, finite and have detailed geometry',()=>{
 const mesh=createVehicleMeshCache(colors), gray=[.43,.53,.62], distinct=new Set();
 for(const type of Object.keys(colors)){const a=mesh(type,true,gray),b=mesh(type,false,gray);assert.ok(a.length>b.length);assert.equal(a.length%18,0);assert.ok(a.every(Number.isFinite));distinct.add(JSON.stringify(a));}
 assert.equal(distinct.size,5);
});
test('mesh caching is isolated per renderer and preserves fallback color',()=>{
 const a=createVehicleMeshCache(colors),b=createVehicleMeshCache(colors);const first=a('unknown',false,[.1,.2,.3]);assert.equal(first,a('unknown',false,[.7,.8,.9]));assert.notEqual(first,b('unknown',false,[.1,.2,.3]));assert.notDeepEqual(first,b('other',false,[.7,.8,.9]));
});
test('camera clamps time and interpolates zoom geometrically',()=>{
 const from={cx:0,cz:0,yaw:0,pitch:1,zoom:8},to={cx:2,cz:4,yaw:1,pitch:.5,zoom:2};const m=cameraTransition(from,to,100);
 assert.ok(Math.abs(cameraSample(m,0).next.zoom-8)<1e-10);assert.equal(cameraSample(m,0).done,false);
 const mid=cameraSample(m,425);assert.equal(mid.next.cx,1);assert.equal(mid.next.cz,2);assert.ok(Math.abs(mid.next.zoom-4)<1e-10);
 const end=cameraSample(m,900);assert.equal(end.done,true);assert.equal(end.next.cx,2);assert.ok(Math.abs(end.next.zoom-2)<1e-10);
});
test('camera crosses the shortest yaw arc without mutating inputs',()=>{
 const from={cx:0,cz:0,yaw:3.1,pitch:1,zoom:2},to={...from,yaw:-3.1};const before=JSON.stringify([from,to]);const m=cameraTransition(from,to,0);assert.ok(m.to.yaw>3.1&&m.to.yaw<3.3);assert.ok(Math.abs(cameraSample(m,325).next.yaw-Math.PI)<1e-10);assert.equal(JSON.stringify([from,to]),before);
});
