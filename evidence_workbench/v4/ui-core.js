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
const api=Object.freeze({themeKey,normalizeTheme,resolveTheme,stateLabel,pct,pathData,sample});
if(typeof module==='object'&&module.exports)module.exports=api;
else root.AdipUI=api;
})(globalThis);
