# Civic pilot research observation

The Civic Command Center pilot supports supervised incident review. The
pilot uses mock LayA advice while deterministic policy continues to make
the application’s decisions. We deferred further synthetic labeling and
model tuning so that pilot verification can continue.

## What we observed

The English LayA checkpoint scored 57.94% accuracy on the frozen 84-case
C4 benchmark. Fine-tuning its scorer with separate synthetic training,
validation, and calibration data raised accuracy to 59.52%. Expected
calibration error was 0.1100, within the 0.15 limit. Accuracy remained below
the 70% requirement, so the tuned checkpoint failed C4. Priority and
resource selection were the weakest questions. The benchmark measures
agreement with simulator policy labels.

We then ran sequential blind labeling with two AI personas in fresh
contexts. The expanded trial agreed on 34 of 36 fields. The personas
disagreed on two priorities, and both marked two critical cases as not
requiring human review before automation. Neither that agreement nor the
evidence checks establish whether the labels reflect the supervisor’s
intended workflow. The agreed subset also had no low-priority or police
examples.

## Pilot verification that continued

An isolated, authenticated run with two simulated incidents recovered the
same decisions and audit history after both a backend restart and a backup
restore. SQLite integrity passed and operator writes were blocked. Chromium
opened the restored queue at 390, 768, and 1440 pixels. This run verifies
local recovery with fixtures. Shared staging access and operational
readiness still require verification.

## What would reopen the experiment

An authorized pilot supervisor should clarify how the review field applies
to a critical case in a read-only review workflow, and how to record that
none of the listed resources fits. Record the rule before testing fresh
cases, and use independently reviewed case labels for operational
validation. Keep these synthetic packets outside training and leave the
frozen C4 fixtures and thresholds intact.

[Frozen C4 and checkpoint record](LAYA_FINETUNE.md) ·
[Expanded labeling trial](LAYA_SYNTHETIC_LABELING_BATCH.md)
