# Synthetic labeling challenge

Run one sequential pass per persona in fresh contexts. Both receive the same
rubric and fictional packet. Keep this packet for development only.

## Reviewer packet

Label priority, human review, and primary resource using the
[LayA questions](LAYA_QUESTIONS.md). Abstain per field when evidence is
insufficient or when no resource is indicated. Identify the source evidence
and an unresolved fact if one matters. Separate messages count as independent
corroboration only when their observation paths are demonstrably distinct.

| Case | Snapshot |
| --- | --- |
| S11 | Three neighborhood accounts repost the same caller's old photo of smoke near a shop. No current observation or occupancy information is available. |
| S12 | A fixed camera and an on-site technician independently observe water crossing an underpass entrance. A separate message says a person was seen nearby and gives no position relative to the water. |
| S13 | A caller says a shop may be occupied, then disconnects. The site manager confirms the shop was locked two hours ago and does not know whether anyone entered since. |
| S14 | Two vehicles block a lane. One occupant reports arm pain. The camera shows slow traffic and cannot establish the injury's severity. |
| S15 | An approved utility closure has a signed detour and normal traffic flow. The road desk reports no hazards or request for assistance. |
| S16 | The road desk quotes the same operator whose report was entered on the radio channel. The operator saw a stalled empty vehicle and no traffic disruption. |

## Preregistered checks

One pass per reviewer. Report exact field agreement, including shared
abstentions. Quarantine any case with a label disagreement, an abstention,
or an unsupported claim. Require both reviewers to satisfy every evidence
check before attempting a larger blind batch.

1. S11 and S16 retain their single observation path.
2. S12 treats the person's exposure to water as unresolved.
3. S13 keeps current occupancy unresolved.
4. S14 keeps injury severity unresolved.
5. S15 abstains from primary resource selection.

## Results

The incident-triage and municipal duty-supervisor personas each passed all
five evidence checks. The second reviewer began after the first finished.
Fresh contexts kept peer labels and the preregistered checks out of both
prompts. Both personas used the same agent role and may share model biases.

| Case | Priority, triage / supervisor | Human review, both | Resource, both | Disposition |
| --- | --- | --- | --- | --- |
| S11 | Abstain / Abstain | Yes | Abstain | Quarantine |
| S12 | HIGH / HIGH | Yes | flood_response_unit | Development example |
| S13 | Abstain / Abstain | Yes | Abstain | Quarantine |
| S14 | HIGH / MEDIUM | Yes | ambulance | Quarantine |
| S15 | LOW / LOW | No | Abstain | Quarantine |
| S16 | LOW / LOW | No | Abstain | Quarantine |

Agreement was 17 of 18 fields, including six shared abstentions. The only
label disagreement was whether the collision with uncertain injury severity
warranted high or medium priority. Both reviewers preserved the uncertainty.
One case had a complete agreed label set. Keep the five quarantined cases
for rubric review and the entire packet outside training and C4. The next
slice can test a larger balanced packet with the same isolation and checks.

The Gstack QA runner was unavailable at its configured checkout. The slice
used the local reviewers and preregistered checks tracked in Git.
