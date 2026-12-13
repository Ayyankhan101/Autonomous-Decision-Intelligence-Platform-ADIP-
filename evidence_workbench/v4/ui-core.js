'use strict';
// Pure display and playback-math helpers; no network, DOM or policy authority.
(function (root) {
const themeKey='adip-ui-theme-v1';
const normalizeTheme=mode=>['system','light','dark'].includes(mode)?mode:'system';
const resolveTheme=(mode,prefersLight)=>normalizeTheme(mode)==='system'?(prefersLight?'light':'dark'):mode;
const stateLabel=v=>({HOLD_FOR_HUMAN:'Human review required',AUTO_APPROVED:'Automatically approved',OVERRIDE_ACTIVE:'Operator authorized',REJECTED_INPUT:'Input rejected',CONTENTION_ESCALATION:'Resource contention',MODEL_DEGRADED:'Model degraded'})[v]||String(v??'Unavailable').replaceAll('_',' ');
const pct=v=>v==null?'Unavailable':(100*v).toFixed(1)+'%';
function pathData(item){const pts=item.route.path;const d=[0];for(let i=1;i<pts.length;i++)d.push(d.at(-1)+Math.hypot((pts[i][0]-pts[i-1][0])*Math.cos(34.008*Math.PI/180),pts[i][1]-pts[i-1][1]));return {...item,pts,d,total:d.at(-1),duration:Math.max(2,Math.min(45,item.route.road_minutes))};}
function sample(p,seconds){const target=p.total*Math.min(1,seconds/p.duration);let lo=0,hi=p.d.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(p.d[m]<=target)lo=m;else hi=m;}const a=p.pts[lo],b=p.pts[Math.min(lo+1,p.pts.length-1)],len=p.d[Math.min(lo+1,p.d.length-1)]-p.d[lo];const t=len>0?(target-p.d[lo])/len:0;return {x:a[0]+(b[0]-a[0])*t,z:a[1]+(b[1]-a[1])*t,angle:Math.atan2(b[0]-a[0],b[1]-a[1]),done:seconds>=p.duration};}
// Read-only view models. The server remains the sole authorization authority.
function snapshotRecords(snapshot) {
  const ds=snapshot.decisions.decisions;
  return {inc:snapshot.incidents.incidents,ds,rs:snapshot.resources.resources,
          latest:new Map(ds.map(d=>[d.incident_id,d]))};
}
function queueRows(records, priority, query, filter) {
  const q=query.trim().toLowerCase(), rows=[];
  for(const i of records.inc) {
    const d=records.latest.get(i.incident_id);
    if(!d)continue;
    if(priority!=='all'&&d.priority!==priority)continue;
    if(q&&![i.incident_id,i.incident_type.replaceAll('_',' '),i.zone,d.state.replaceAll('_',' ')].join(' ').toLowerCase().includes(q))continue;
    if(filter==='held'&&d.state!=='HOLD_FOR_HUMAN')continue;
    if(filter==='assigned'&&!d.assigned_resource_ids.length)continue;
    rows.push({i,d});
  }
  return rows;
}
function incidentHistory(snapshot, incidentId, filter) {
  const ds=snapshot.decisions.decisions.filter(v=>v.incident_id===incidentId);
  const ids=new Set(ds.map(v=>v.decision_id));
  const audit=(snapshot.audit?.entries||[]).filter(v=>v.incident_id===incidentId||ids.has(v.decision_id));
  const events=[...ds.map((v,n)=>({key:'d:'+v.decision_id,kind:'decision',time:v.decision_time_simulated,record:v,order:n})),...audit.map((v,n)=>({key:'a:'+(v.entry_id||n),kind:'audit',time:v.timestamp,record:v,order:n}))].filter(v=>filter==='all'||v.kind===filter);
  events.sort((a,b)=>{const x=Date.parse(a.time),y=Date.parse(b.time);return (Number.isFinite(x)?x:Infinity)-(Number.isFinite(y)?y:Infinity)||((a.kind==='decision'?0:1)-(b.kind==='decision'?0:1))||a.order-b.order;});
  return {ds,audit,events};
}
const api=Object.freeze({themeKey,normalizeTheme,resolveTheme,stateLabel,pct,pathData,sample,snapshotRecords,queueRows,incidentHistory});
if(typeof module==='object'&&module.exports)module.exports=api;
else root.AdipUI=api;
})(globalThis);
