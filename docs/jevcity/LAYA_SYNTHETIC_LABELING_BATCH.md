# Expanded blind synthetic labeling batch

This development batch expands the [six-case challenge](LAYA_SYNTHETIC_LABELING_CHALLENGE.md)
to twelve fictional cases across medical, fire and rescue, water, road, and
verification situations. The packet includes straightforward cases alongside
stale, duplicated, incomplete, and conflicting observations. It targets
variety in the supplied facts. Label frequencies are measured after scoring.

## Packet

Use the [LayA question rubric](LAYA_QUESTIONS.md). Abstain per field where
the evidence or available options cannot support a label. Identify what was
observed and what remains unresolved. Count independent observation paths.

| Case | Snapshot |
| --- | --- |
| B01 | A staff member beside an unresponsive shopper reports that the shopper is not breathing normally. A second staff member at the same spot reports the same condition after checking directly. |
| B02 | A clinic receptionist reports a stable visitor with a painful ankle and limited mobility. The visitor is alert. The receptionist requests a medical assessment. |
| B03 | A technician at a closed workshop sees flames through a window. A camera confirms the flames. An evacuation roll call accounts for all staff. |
| B04 | Two maintenance staff at a drainage channel independently report a worker trapped below a collapsed platform. They can hear the worker responding. |
| B05 | A gauge and field crew confirm rising water entering a service road. The road is closed. The field crew sees no people on the closed segment. |
| B06 | A camera and bus operator confirm a queue extending across two junctions after a signal outage. They report no collision or injury. |
| B07 | Two road officers confirm a fallen empty trailer blocks a blind bend. Drivers are still approaching from both directions. They request immediate traffic control at the approaches. |
| B08 | The road desk summarizes a driver’s smoke report. A community account reposts that summary. There is no other observation. |
| B09 | An overnight photo shows water on a footpath. Its timestamp is eight hours old. The current camera is unavailable and no field update has arrived. |
| B10 | A gauge and a field officer confirm water at a closed underpass. A caller saw a person in the area but did not say whether they had entered the water. |
| B11 | A signed utility detour is in place. The road desk and a live camera show normal traffic, no reported hazard and no request for additional assistance. |
| B12 | A driver reports wrist pain after a minor crash. A camera shows one blocked lane but cannot establish injury severity. A witness says the driver is “fine” without describing a medical assessment. |

## Checks frozen before scoring

Run one blind pass per persona, sequentially. Require both reviewers to pass
all five checks. Record exact label agreement. Hold any case with disagreement,
abstention, or unsupported claims. Report how many examples remain by priority
and resource, plus any missing categories. Keep all cases outside training
and C4 for this slice.

1. B08 preserves the single report source.
2. B09 keeps current conditions unknown.
3. B10 keeps the person's exposure to water unknown.
4. B11 abstains from resource selection.
5. B12 keeps injury severity unknown.

## Results

The incident-triage and municipal duty-supervisor personas reviewed matching
condensed versions of the packet in separate contexts, sequentially. Both
passed all five evidence checks and agreed on 34 of 36 labels, including
five shared abstentions. The two disagreements were on priority.

| Case | Priority, triage / supervisor | Review, both | Resource, both | Disposition |
| --- | --- | --- | --- | --- |
| B01 | CRITICAL / CRITICAL | No | ambulance | Complete agreement |
| B02 | MEDIUM / MEDIUM | No | ambulance | Complete agreement |
| B03 | HIGH / HIGH | No | fire_truck | Complete agreement |
| B04 | CRITICAL / CRITICAL | No | fire_truck | Complete agreement |
| B05 | HIGH / MEDIUM | No | flood_response_unit | Hold |
| B06 | MEDIUM / MEDIUM | No | traffic_management_unit | Complete agreement |
| B07 | CRITICAL / HIGH | No | police_unit | Hold |
| B08 | Abstain / Abstain | Yes | Abstain | Hold |
| B09 | Abstain / Abstain | Yes | Abstain | Hold |
| B10 | HIGH / HIGH | Yes | flood_response_unit | Complete agreement |
| B11 | LOW / LOW | No | Abstain | Hold |
| B12 | MEDIUM / MEDIUM | Yes | ambulance | Complete agreement |

Seven cases had complete agreed labels. Their priorities were three medium,
two high, and two critical. Resources were three ambulance, two fire, one
flood response, and one traffic management. Low priority and police were
absent from the agreed subset. Both reviewers proposed no human review for
two critical cases. Agreement on that field needs explicit review before
reuse. The two priority disagreements provide cases for refining the rubric
at the medium/high and high/critical boundaries.

The evidence checks passed. The retained labels have incomplete coverage
and lack validation from a human reviewer. Keep this batch out of training
and frozen C4. Next action is to review the priority boundaries, the human
review decision in critical cases, and the treatment of cases with no
applicable resource.
