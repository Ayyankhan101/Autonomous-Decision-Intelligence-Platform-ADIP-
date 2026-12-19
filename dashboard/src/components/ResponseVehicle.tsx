import type { IncidentRecord, ResourceType } from '../types/api';

const appearance: Record<ResourceType, [string, string]> = {
  ambulance: ['#f4f8fc', '#1571e5'],
  fire_truck: ['#e44932', '#ffcb4c'],
  police_unit: ['#223d62', '#dbeafe'],
  flood_response_unit: ['#009d91', '#c5faf1'],
  traffic_management_unit: ['#efaa21', '#202f46'],
};

const categories: Record<IncidentRecord['incident_type'], ResourceType> = {
  accident: 'ambulance', fire: 'fire_truck', flood: 'flood_response_unit', traffic_spike: 'traffic_management_unit',
};

export function IncidentSymbol({ type }: { type: IncidentRecord['incident_type'] }) {
  return <ResponseVehicle type={categories[type]} />;
}

export function ResponseVehicle({ type }: { type: ResourceType }) {
  const [body, stripe] = appearance[type];
  const fire = type === 'fire_truck';
  return <svg className="response-vehicle" aria-hidden="true" viewBox="0 0 96 46">
    <ellipse cx="47" cy="40" rx="44" ry="3" fill="#344157" opacity=".14" />
    <path fill="#354457" d="M5 29h85v7H5z" />
    <rect x="3" y="8" width="55" height="25" rx="3" fill={body} stroke="#64748b" strokeWidth=".7"/>
    <path d="M59 12h16l9 12 6 2v8H59Z" fill={body} stroke="#617288" strokeWidth=".8" />
    <path d="M63 14h11l7 10H63z" fill="#2f4c67"/><path d="M64 15h9l2 3-11 4z" fill="#8db6d6"/>
    <path d="M4 25h54v6H4zm56 1h22v4H60z" fill={stripe} />
    <path d="M5 10h51M61 13h14" stroke="#fff" opacity=".7"/>
    <rect x="63" y="9" width="10" height="3" rx="1" fill={fire ? '#146ee0' : '#eb4749'}/>
    {fire ? <g stroke="#667486" fill="#dce4ea">
      <rect x="8" y="13" width="19" height="13"/><rect x="30" y="13" width="19" height="13"/>
      <path d="M5 5h62M5 7h62M8 16h19m3 0h19M8 20h19m3 0h19M8 23h19m3 0h19"/>
    </g> : type === 'ambulance' ? <path d="M26 12h5v4h4v5h-4v4h-5v-4h-4v-5h4z" fill="#ef4941"/>
      : <path d="M9 14h19v7H9zm23 0h18v7H32z" fill="#273b54" opacity=".72"/>}
    <path d="M86 27h4v3h-4z" fill="#fff3ad"/><path stroke="#34475c" strokeWidth="2" d="M84 34h9M4 34h6" />
    {[18,73].map(x => <g key={x}><circle cx={x} cy="34" r="7" fill="#202b3b"/><circle cx={x} cy="34" r="4.3" fill="#a8b5c1"/><circle cx={x} cy="34" r="2.2" fill="#58687a"/></g>)}
  </svg>;
}
