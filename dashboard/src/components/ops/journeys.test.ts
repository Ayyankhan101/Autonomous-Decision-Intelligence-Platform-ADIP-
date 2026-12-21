import {describe,expect,it} from 'vitest'
import {assignments,routeProgress} from './journeys'
import {streetPreview,finalize,pointAlong} from './opsRouter'
import {entityPos,unproject,type OpsSnapshot} from './opsData'
import {jitteredPosition} from '../../data/peshawarZones'
import type {DecisionState} from '../../types/api'
function snapshot(state:DecisionState='AUTO_APPROVED'){
 return {
 state:{feed_mode:'mock'},
 incidents:[{incident_id:'inc-00002',zone:'north',lifecycle:'resource_assigned',assigned_resource_ids:['fire-01']}],
 decisions:[{decision_id:'d',incident_id:'inc-00002',assigned_resource_ids:['fire-01'],state}],
 resources:[{resource_id:'fire-01',zone:'north',assigned_incident_id:'inc-00002',status:'assigned'}]
 } as OpsSnapshot
}
describe('response visualization',()=>{
 it.each(['HOLD_FOR_HUMAN','CONTENTION_ESCALATION','REJECTED_INPUT'] as const)('suppresses %s even over an older assignment',state=>{
 const s=snapshot()
 s.decisions.push(...snapshot(state).decisions)
 expect(assignments(s)).toHaveLength(0)
 })
 it('requires matching current records and excludes isolated runs',()=>{
 const s=snapshot()
 expect(assignments(s)).toHaveLength(1)
 s.decisions[0].dry_run=true
 expect(assignments(s)).toHaveLength(0)
 s.decisions[0].dry_run=false
 s.resources[0].assigned_incident_id=null
 expect(assignments(s)).toHaveLength(0)
 })
 it('clears when incidents resolve or reset',()=>{
 const s=snapshot()
 s.incidents[0].lifecycle='resolved'
 expect(assignments(s)).toEqual([])
 s.incidents=[]
 expect(assignments(s)).toEqual([])
 })
 it('uses identical positions across map projections',()=>{
 const pos=unproject(entityPos(null,null,'north','fire-01',.006))
 expect(pos).toEqual(jitteredPosition('north','fire-01',.006))
 const explicit=unproject(entityPos(34.01,71.61,'east','inc-00001'))
 expect(explicit).toEqual([34.01,71.61])
 })
 it('only advances with the simulated clock when an estimate exists',()=>{
 const t='2026-09-27T10:00:00Z'
 expect(routeProgress(t,t,20)).toBe(0)
 expect(routeProgress(t,'2026-09-27T10:00:10Z',20)).toBe(.5)
 expect(routeProgress(t,'2026-09-27T10:00:31Z',20)).toBe(1)
 expect(routeProgress(t,t,null)).toBeNull()
 })
 it('snaps a local sketch to roads and refuses a distant endpoint',()=>{
 const [a]=assignments(snapshot())
 const points=streetPreview(a.from,a.to)
 expect(points).toBeTruthy()
 const track=finalize(points!)!
 expect(pointAlong(track,track.total).x).toBeCloseTo(points!.at(-1)!.x)
 expect(streetPreview(a.from,{x:50,z:60})).toBeNull()
 })
})
