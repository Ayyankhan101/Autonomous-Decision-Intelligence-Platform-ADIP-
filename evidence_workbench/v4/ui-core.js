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
// Pure city geometry and camera interpolation; no DOM, network or authorization.
function vert(buf,p,c){buf.push(...p,...c);}
function cube(buf,x,z,angle,ox,oy,oz,w,h,l,col){const p=[];for(const yy of [0,1])for(const zz of [-1,1])for(const xx of [-1,1]){const a=ox+xx*w/2,b=oz+zz*l/2;p.push([x+a*Math.cos(angle)+b*Math.sin(angle),oy+yy*h,z-a*Math.sin(angle)+b*Math.cos(angle)]);}const faces=[[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5],[4,5,7,6],[0,2,3,1]];faces.forEach((f,i)=>{const shade=[.65,.78,.52,.88,1,.5][i],c=col.map(v=>v*shade);for(const j of [f[0],f[1],f[2],f[0],f[2],f[3]])vert(buf,p[j],c);});}
// Original procedural display meshes. They are not scale models or live GPS.
function createVehicleMeshCache(colors) {
const vehicleMeshes=new Map();
function wheel(buf,side,oz,radius,width,centerY){
 const black=[.045,.055,.075],hub=[.62,.70,.76];const n=10;
 const inner=side*(.49-width/2),outer=side*(.49+width/2);
 for(let j=0;j<n;j++){const a=j*2*Math.PI/n,b=(j+1)*2*Math.PI/n;const point=(x,t,r=radius)=>[x,centerY+Math.sin(t)*r,oz+Math.cos(t)*r];const p=point(inner,a),q=point(inner,b),r=point(outer,a),t=point(outer,b);for(const v of [p,q,r,q,t,r])vert(buf,v,black.map(c=>c*(.8+.2*Math.cos(a)**2)));for(const v of [[outer,centerY,oz],r,t])vert(buf,v,black);for(const v of [[outer+side*.006,centerY,oz],point(outer+side*.006,a,radius*.52),point(outer+side*.006,b,radius*.52)])vert(buf,v,hub);}
}
function vehicleMesh(type,detail,gray){
 const key=type+':'+detail;if(vehicleMeshes.has(key))return vehicleMeshes.get(key);
 const v=[],col=colors[type]||gray,glass=[.12,.26,.39],black=[.055,.07,.085],silver=[.72,.79,.84],white=[.94,.96,1],red=[.93,.12,.16],yellow=[1,.79,.12];
 const box=(ox,oy,oz,w,h,l,c)=>cube(v,0,0,0,ox,oy,oz,w,h,l,c);
 const tall=['ambulance','fire_truck','flood_response_unit'].includes(type),truck=type==='fire_truck',police=type==='police_unit',traffic=type==='traffic_management_unit';
 box(0,.14,0,.88,.21,1.72,black);box(0,.35,0,.94,.34,1.68,col);
 // A separate bonnet, cab and rear body give each vehicle a distinctive silhouette.
 box(0,.69,.36,.83,tall?.36:.27,.62,police?white:col);box(0,.68,.73,.83,.12,.23,col);
 box(0,.80,.68,.73,.19,.035,glass);box(0,.37,.86,.78,.10,.055,silver);
 if(tall){box(0,.69,-.33,.95,.57,1.0,col);box(0,1.26,-.33,.91,.045,.95,truck?silver:col);}else{box(0,.68,-.42,.91,.14,.75,col);box(0,.77,-.10,.78,.20,.68,police?white:col);box(0,.76,-.46,.72,.14,.04,glass);}
 for(const side of [-1,1]){for(const z of [-.53,.54]){if(detail)wheel(v,side,z,.20,.16,.21);else box(side*.49,.035,z,.16,.35,.35,black);}box(side*.429,.80,.35,.025,.18,.28,glass);box(side*.481,.52,-.22,.025,.10,.88,type==='ambulance'?red:police?white:traffic?black:silver);
 if(detail){box(side*.50,.58,.55,.09,.09,.10,black);box(side*.50,.62,.55,.07,.018,.08,silver);box(side*.36,.57,.856,.15,.10,.03,white);box(side*.36,.52,-.858,.14,.085,.03,red);box(side*.47,.71,-.08,.026,.035,.10,silver);}
 }
 if(type==='ambulance'){box(0,1.31,-.33,.52,.025,.13,red);box(0,1.31,-.33,.13,.027,.52,red);if(detail){for(const side of [-1,1]){box(side*.482,.90,-.40,.019,.12,.38,red);box(side*.483,.80,-.40,.02,.32,.12,red);}box(0,.76,-.84,.025,.41,.025,silver);box(-.23,.94,-.842,.29,.20,.025,glass);box(.23,.94,-.842,.29,.20,.025,glass);}}
 if(truck){for(const side of [-1,1]){box(side*.20,1.31,-.32,.045,.08,.95,silver);if(detail){box(side*.479,.74,-.30,.022,.36,.73,silver);for(let j=0;j<4;j++)box(side*.493,.77+j*.07,-.30,.012,.012,.68,black);}}for(let j=0;j<6;j++)box(0,1.35,-.73+j*.16,.40,.035,.04,silver);}
 if(police){box(0,.99,-.08,.32,.03,.38,col);box(0,.99,-.08,.45,.03,.10,col);}
 if(type==='flood_response_unit'){box(0,1.31,-.34,.71,.10,.75,yellow);box(0,1.41,-.34,.48,.04,.52,black);box(0,1.45,-.34,.37,.06,.43,col);}
 if(traffic){box(0,.82,-.48,.64,.13,.42,black);box(0,.95,-.48,.44,.025,.08,yellow);box(.18,.95,-.48,.09,.03,.22,yellow);}
 vehicleMeshes.set(key,v);return v;
}
return vehicleMesh;
}
function cameraTransition(from,to,start,duration=650){
 const target={...to,yaw:from.yaw+Math.atan2(Math.sin(to.yaw-from.yaw),Math.cos(to.yaw-from.yaw))};
 return {from,to:target,start,duration};
}
function cameraSample(m,now){
 const t=Math.max(0,Math.min(1,(now-m.start)/m.duration)),e=t*t*(3-2*t),next={};
 for(const k of ['cx','cz','yaw','pitch'])next[k]=m.from[k]+(m.to[k]-m.from[k])*e;
 next.zoom=Math.exp(Math.log(m.from.zoom)+(Math.log(m.to.zoom)-Math.log(m.from.zoom))*e);
 return {next,done:t===1};
}
const api=Object.freeze({themeKey,normalizeTheme,resolveTheme,stateLabel,pct,pathData,sample,snapshotRecords,queueRows,incidentHistory,cube,createVehicleMeshCache,cameraTransition,cameraSample});
if(typeof module==='object'&&module.exports)module.exports=api;
else root.AdipUI=api;
})(globalThis);
