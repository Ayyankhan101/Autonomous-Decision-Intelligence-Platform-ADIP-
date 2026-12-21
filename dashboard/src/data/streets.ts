import raw from './peshawarLocal.json?raw'
import {PESHAWAR_ROADS,type RoadWay} from './peshawarRoads'

const local:number[][]=JSON.parse(raw)
export const streets:RoadWay[]=[...PESHAWAR_ROADS,...local.map(([id,...coords])=>{
 const pts:RoadWay['pts']=[]
 for(let i=0;i<coords.length;i+=2)pts.push([coords[i]/1000,coords[i+1]/1000])
 return {id,cls:'local',pts}
})]
