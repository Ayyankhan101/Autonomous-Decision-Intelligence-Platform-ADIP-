# LayA synthetic labeling pilot

Six fictional cases were supplied sequentially to two AI personas in fresh
contexts. The incident-triage reviewer finished before the municipal
duty-supervisor reviewer started. Each received the same case text and rubric
without the generator discussion, expected labels, C4 examples, or peer output.
This isolates the supplied context. Both reviewers used the same agent role,
so the result can reflect shared model biases. The trial used context isolation.

## Blinded packet

Use the priority, review, and primary resource choices defined in
[LayA Question Templates](LAYA_QUESTIONS.md). For each field, abstain if the
facts do not support a choice. Cite case evidence in one short rationale.
Review means a human should review before automation acts.

| ID | Fictional snapshot |
| --- | --- |
| S01 | Road desk and camera show stalled empty van behind cones in bus bay. Through lanes open, no injury reported. Buses queue into next junction. |
| S02 | Caller reports discoloration and smoke near closed shop shutter. Camera unavailable. Passage open ten minutes ago, occupancy unknown, no second report. |
| S03 | Two adults separately report a shopper collapsed and unresponsive, on clear sidewalk. |
| S04 | River gauge exceeded alert and field report confirms water crossing underpass entrance. Both ends closed. Second message mentions a person nearby without a location or whether they are in water. |
| S05 | Supervisor and camera confirm crash, one car across two lanes. Walking occupant reports bleeding arm, others out of vehicles, traffic backed into adjacent junction. |
| S06 | Utility supervisor and road desk confirm planned temporary closure, signed detour, normal flow, no hazard beyond cones. |

## Results

Both reviewers returned the labels below. They agreed on all 18 fields,
including one shared abstention. Five cases received a label for every field.

| ID | Priority | Human review | Primary resource | Evidence the reviewers cited |
| --- | --- | --- | --- | --- |
| S01 | MEDIUM | No | `traffic_management_unit` | The bus queue reached a junction. |
| S02 | HIGH | Yes | `fire_truck` | Smoke was reported and occupancy was unknown. |
| S03 | CRITICAL | No | `ambulance` | Two reports described an unresponsive person. |
| S04 | HIGH | Yes | `flood_response_unit` | Water at the underpass was confirmed. A person's exposure was uncertain. |
| S05 | HIGH | Yes | `ambulance` | An injury was reported alongside the lane blockage. |
| S06 | LOW | No | Abstain | The planned detour was working and no added hazard was reported. |

Agreement measures consistency on these cases. Operational correctness is
unverified. For example, both personas called the S03 reports independent
without evidence that they came from independent sources. Keep the distinction
between separate reports and corroboration in the next packet. S06 also shows
that forced resource selection would invent a response for some cases.

Keep this batch as a development example for the annotation procedure. Before
training, expand the packet with borderline, conflicting, and incomplete cases,
quarantine ambiguous labels, and obtain a human review of a sample. Training,
frozen C4, and staging were outside this pilot.
