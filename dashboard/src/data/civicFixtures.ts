import type { Scenario } from '../civic/replay';

export const scenarios: Scenario[] = [
  {
    "id": "accident",
    "title": "Road accident",
    "place": "Grand Trunk Road",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "central",
        "lat": 34.012,
        "lon": 71.586,
        "note": "Four vehicles collided. Two lanes are blocked and three injuries were reported.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "AUTO_APPROVED",
      "priority": "HIGH",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0
        },
        "mean_veracity": 1.0,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0
        }
      },
      "matched_rules": [
        "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
        "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
        "R-AUTO-APPROVE-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "CRITICAL",
          "confidence": 0.9569
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.47,
          "confidence": 0.8082
        },
        "data_quality": {
          "data_quality_score": 0.08601636350275958,
          "anomaly": false,
          "reasons": [
            "dq_model_score:0.09"
          ]
        },
        "situational_anomaly": false,
        "anomaly": {
          "data_quality_anomaly": false,
          "data_quality_score": 0.08601636350275958,
          "situational_anomaly": false,
          "reasons": [
            "dq_model_score:0.09"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "CRITICAL",
        "suggested_needs_human_review": false,
        "recommended_resource_type": "ambulance",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.15,
          "HIGH": 0.15,
          "CRITICAL": 0.55
        },
        "state_hash": "sha256:1582c090cb1e887416180dafa4d77592511555f552266395c941032fe87545e4",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "policy_finalized"
      },
      "overall_confidence": 0.8082,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "ambulance"
      ],
      "assigned_resource_ids": [
        "A-01"
      ],
      "available_resource_ids": [
        "A-02"
      ],
      "reasons": [
        "Policy invariant 5 requires two independent supporting model signals for CRITICAL.",
        "Laya suggested CRITICAL, but fewer than two independent upstream model signals crossed their CRITICAL threshold.",
        "Automated decision approved at HIGH priority."
      ],
      "decision_time_simulated": "2026-09-27T10:00:01Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9569,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.47,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.08601636350275958,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "negative",
            "source": "laya_advisory"
          },
          {
            "label": "resource_scarcity",
            "score": 0.0,
            "direction": "neutral",
            "source": "resource_pool"
          }
        ],
        "clause_id": "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.47] - [data_quality_risk 0.09] - [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
      }
    },
    "previews": {
      "A-01": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "AUTO_APPROVED",
        "priority": "HIGH",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
          "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "R-AUTO-APPROVE-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "CRITICAL",
            "confidence": 0.9569
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.47,
            "confidence": 0.8082
          },
          "data_quality": {
            "data_quality_score": 0.08601636350275958,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.08601636350275958,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "CRITICAL",
          "suggested_needs_human_review": false,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.15,
            "HIGH": 0.15,
            "CRITICAL": 0.55
          },
          "state_hash": "sha256:d40451d4f598094592aa2c184499b846f3f185e842ca743297d49af82f711b79",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "policy_finalized"
        },
        "overall_confidence": 0.8082,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [
          "A-02"
        ],
        "available_resource_ids": [],
        "reasons": [
          "Policy invariant 5 requires two independent supporting model signals for CRITICAL.",
          "Laya suggested CRITICAL, but fewer than two independent upstream model signals crossed their CRITICAL threshold.",
          "Automated decision approved at HIGH priority."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9569,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.47,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.08601636350275958,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "negative",
              "source": "laya_advisory"
            },
            {
              "label": "resource_scarcity",
              "score": 0.0,
              "direction": "neutral",
              "source": "resource_pool"
            }
          ],
          "clause_id": "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.47] - [data_quality_risk 0.09] - [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
        }
      },
      "A-02": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "AUTO_APPROVED",
        "priority": "HIGH",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
          "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "R-AUTO-APPROVE-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "CRITICAL",
            "confidence": 0.9569
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.47,
            "confidence": 0.8082
          },
          "data_quality": {
            "data_quality_score": 0.08601636350275958,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.08601636350275958,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "CRITICAL",
          "suggested_needs_human_review": false,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.15,
            "HIGH": 0.15,
            "CRITICAL": 0.55
          },
          "state_hash": "sha256:d40451d4f598094592aa2c184499b846f3f185e842ca743297d49af82f711b79",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "policy_finalized"
        },
        "overall_confidence": 0.8082,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [
          "A-01"
        ],
        "available_resource_ids": [],
        "reasons": [
          "Policy invariant 5 requires two independent supporting model signals for CRITICAL.",
          "Laya suggested CRITICAL, but fewer than two independent upstream model signals crossed their CRITICAL threshold.",
          "Automated decision approved at HIGH priority."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9569,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.47,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.08601636350275958,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "negative",
              "source": "laya_advisory"
            },
            {
              "label": "resource_scarcity",
              "score": 0.0,
              "direction": "neutral",
              "source": "resource_pool"
            }
          ],
          "clause_id": "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.47] - [data_quality_risk 0.09] - [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
        }
      },
      "A-01,A-02": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "HOLD_FOR_HUMAN",
        "priority": "HIGH",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
          "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "R-LAYA-HUMAN-REVIEW-SUGGESTED-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "CRITICAL",
            "confidence": 0.9569
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.47,
            "confidence": 0.8082
          },
          "data_quality": {
            "data_quality_score": 0.08601636350275958,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.08601636350275958,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.09"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "CRITICAL",
          "suggested_needs_human_review": true,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.15,
            "HIGH": 0.15,
            "CRITICAL": 0.55
          },
          "state_hash": "sha256:67bf86734a308622958886bec01b19ffd84bef94f908f0ab3e8143f88aa614d5",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "human_required"
        },
        "overall_confidence": 0.8082,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Policy invariant 5 requires two independent supporting model signals for CRITICAL.",
          "Laya suggested CRITICAL, but fewer than two independent upstream model signals crossed their CRITICAL threshold.",
          "Laya recommended human review for this incident.",
          "Case routed to human review."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9569,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.47,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.08601636350275958,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "negative",
              "source": "laya_advisory"
            }
          ],
          "clause_id": "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.47] - [data_quality_risk 0.09] - [laya_advisory 0.55] -> CLAUSE R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
        }
      }
    }
  },
  {
    "id": "fire",
    "title": "Structure fire",
    "place": "Cantonment",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "central",
        "lat": 34.01,
        "lon": 71.585,
        "note": "A structure fire was reported near the Cantonment. One lane is blocked.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "AUTO_APPROVED",
      "priority": "HIGH",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0
        },
        "mean_veracity": 1.0,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0
        }
      },
      "matched_rules": [
        "R-AUTO-APPROVE-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "HIGH",
          "confidence": 0.9556
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.2,
          "confidence": 0.6452
        },
        "data_quality": {
          "data_quality_score": 0.047311612056281385,
          "anomaly": false,
          "reasons": [
            "dq_model_score:0.05"
          ]
        },
        "situational_anomaly": false,
        "anomaly": {
          "data_quality_anomaly": false,
          "data_quality_score": 0.047311612056281385,
          "situational_anomaly": false,
          "reasons": [
            "dq_model_score:0.05"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "HIGH",
        "suggested_needs_human_review": false,
        "recommended_resource_type": "fire_truck",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.15,
          "HIGH": 0.55,
          "CRITICAL": 0.15
        },
        "state_hash": "sha256:825b1c7c24a3049907c3b15b1896b363c47b11ae49a1159da6974b810cd77212",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "laya_proposed"
      },
      "overall_confidence": 0.6452,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "fire_truck"
      ],
      "assigned_resource_ids": [
        "F-01"
      ],
      "available_resource_ids": [],
      "reasons": [
        "Automated decision approved at HIGH priority."
      ],
      "decision_time_simulated": "2026-09-27T10:00:01Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9556,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.2,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.047311612056281385,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "positive",
            "source": "laya_advisory"
          },
          {
            "label": "resource_scarcity",
            "score": 0.0,
            "direction": "neutral",
            "source": "resource_pool"
          }
        ],
        "clause_id": "R-AUTO-APPROVE-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.20] - [data_quality_risk 0.05] + [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-AUTO-APPROVE-01"
      }
    },
    "previews": {
      "F-01": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "CONTENTION_ESCALATION",
        "priority": "HIGH",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-AUTO-APPROVE-01",
          "R-CONTENTION-ESCALATE-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "HIGH",
            "confidence": 0.9556
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.2,
            "confidence": 0.6452
          },
          "data_quality": {
            "data_quality_score": 0.047311612056281385,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.05"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.047311612056281385,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.05"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "HIGH",
          "suggested_needs_human_review": false,
          "recommended_resource_type": "fire_truck",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.15,
            "HIGH": 0.55,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:825b1c7c24a3049907c3b15b1896b363c47b11ae49a1159da6974b810cd77212",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "laya_proposed"
        },
        "overall_confidence": 0.6452,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "fire_truck"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Required resources unavailable; contention escalation instead of a false successful allocation."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9556,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.2,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.047311612056281385,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            },
            {
              "label": "resource_scarcity",
              "score": 1.0,
              "direction": "negative",
              "source": "resource_pool"
            }
          ],
          "clause_id": "R-CONTENTION-ESCALATE-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.20] - [data_quality_risk 0.05] + [laya_advisory 0.55] - [resource_scarcity 1.00] -> CLAUSE R-CONTENTION-ESCALATE-01"
        }
      }
    }
  },
  {
    "id": "conflict",
    "title": "Conflicting reports",
    "place": "Central and east Peshawar",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "central",
        "lat": 34.012,
        "lon": 71.586,
        "note": "A caller reported a collision on Grand Trunk Road. A second caller placed it in a different zone.",
        "validation": "soft_flagged"
      },
      {
        "id": "evt-000002",
        "source": "sensor-inject-01",
        "time": "2026-09-27T10:00:02+00:00",
        "zone": "east",
        "lat": 34.024,
        "lon": 71.612,
        "note": "The second report places the collision in east Peshawar.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "HOLD_FOR_HUMAN",
      "priority": "MEDIUM",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0,
          "sensor-inject-01": 0.75
        },
        "mean_veracity": 0.875,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0,
          "sensor-inject-01": 1.0
        }
      },
      "matched_rules": [
        "R-LAYA-HUMAN-REVIEW-SUGGESTED-01",
        "R-DATA-QUALITY-HOLD-01",
        "R-LOW-CONFIDENCE-HOLD-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "MEDIUM",
          "confidence": 0.9594
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.26,
          "confidence": 0.6766
        },
        "data_quality": {
          "data_quality_score": 0.5,
          "anomaly": true,
          "reasons": [
            "conflicting_injury_count",
            "conflicting_location",
            "conflicting_road_segment",
            "dq_model_score:0.02"
          ]
        },
        "situational_anomaly": true,
        "anomaly": {
          "data_quality_anomaly": true,
          "data_quality_score": 0.5,
          "situational_anomaly": true,
          "reasons": [
            "conflicting_injury_count",
            "conflicting_location",
            "conflicting_road_segment",
            "dq_model_score:0.02"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "MEDIUM",
        "suggested_needs_human_review": true,
        "recommended_resource_type": "ambulance",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.55,
          "HIGH": 0.15,
          "CRITICAL": 0.15
        },
        "state_hash": "sha256:c7eb085a6bd88a4114702a573727ad69dea08b8764d70fe9654678dfc9861e11",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "human_required"
      },
      "overall_confidence": 0.5,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "ambulance"
      ],
      "assigned_resource_ids": [],
      "available_resource_ids": [],
      "reasons": [
        "Laya recommended human review for this incident.",
        "Data-quality anomaly detected: conflicting_injury_count, conflicting_location, conflicting_road_segment, dq_model_score:0.02.",
        "Overall confidence 0.50 below gate 0.60; case routed to human review.",
        "Case routed to human review."
      ],
      "decision_time_simulated": "2026-09-27T10:00:02Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9594,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.26,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.5,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "positive",
            "source": "laya_advisory"
          }
        ],
        "clause_id": "R-DATA-QUALITY-HOLD-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.50] + [laya_advisory 0.55] -> CLAUSE R-DATA-QUALITY-HOLD-01"
      }
    },
    "previews": {
      "A-01": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "HOLD_FOR_HUMAN",
        "priority": "MEDIUM",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 0.75
          },
          "mean_veracity": 0.875,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 1.0
          }
        },
        "matched_rules": [
          "R-LAYA-HUMAN-REVIEW-SUGGESTED-01",
          "R-DATA-QUALITY-HOLD-01",
          "R-LOW-CONFIDENCE-HOLD-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "MEDIUM",
            "confidence": 0.9594
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.26,
            "confidence": 0.6766
          },
          "data_quality": {
            "data_quality_score": 0.5,
            "anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          },
          "situational_anomaly": true,
          "anomaly": {
            "data_quality_anomaly": true,
            "data_quality_score": 0.5,
            "situational_anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "MEDIUM",
          "suggested_needs_human_review": true,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.55,
            "HIGH": 0.15,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:80504a30335afda77c83c4f4d2ef96aa56193a0a75f7a6ceb5568092810a62ed",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "human_required"
        },
        "overall_confidence": 0.5,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Laya recommended human review for this incident.",
          "Data-quality anomaly detected: conflicting_injury_count, conflicting_location, conflicting_road_segment, dq_model_score:0.02.",
          "Overall confidence 0.50 below gate 0.60; case routed to human review.",
          "Case routed to human review."
        ],
        "decision_time_simulated": "2026-09-27T10:00:02Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9594,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.26,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.5,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            }
          ],
          "clause_id": "R-DATA-QUALITY-HOLD-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.50] + [laya_advisory 0.55] -> CLAUSE R-DATA-QUALITY-HOLD-01"
        }
      },
      "A-02": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "HOLD_FOR_HUMAN",
        "priority": "MEDIUM",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 0.75
          },
          "mean_veracity": 0.875,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 1.0
          }
        },
        "matched_rules": [
          "R-LAYA-HUMAN-REVIEW-SUGGESTED-01",
          "R-DATA-QUALITY-HOLD-01",
          "R-LOW-CONFIDENCE-HOLD-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "MEDIUM",
            "confidence": 0.9594
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.26,
            "confidence": 0.6766
          },
          "data_quality": {
            "data_quality_score": 0.5,
            "anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          },
          "situational_anomaly": true,
          "anomaly": {
            "data_quality_anomaly": true,
            "data_quality_score": 0.5,
            "situational_anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "MEDIUM",
          "suggested_needs_human_review": true,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.55,
            "HIGH": 0.15,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:80504a30335afda77c83c4f4d2ef96aa56193a0a75f7a6ceb5568092810a62ed",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "human_required"
        },
        "overall_confidence": 0.5,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Laya recommended human review for this incident.",
          "Data-quality anomaly detected: conflicting_injury_count, conflicting_location, conflicting_road_segment, dq_model_score:0.02.",
          "Overall confidence 0.50 below gate 0.60; case routed to human review.",
          "Case routed to human review."
        ],
        "decision_time_simulated": "2026-09-27T10:00:02Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9594,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.26,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.5,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            }
          ],
          "clause_id": "R-DATA-QUALITY-HOLD-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.50] + [laya_advisory 0.55] -> CLAUSE R-DATA-QUALITY-HOLD-01"
        }
      },
      "A-01,A-02": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "HOLD_FOR_HUMAN",
        "priority": "MEDIUM",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 0.75
          },
          "mean_veracity": 0.875,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0,
            "sensor-inject-01": 1.0
          }
        },
        "matched_rules": [
          "R-LAYA-HUMAN-REVIEW-SUGGESTED-01",
          "R-DATA-QUALITY-HOLD-01",
          "R-LOW-CONFIDENCE-HOLD-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "MEDIUM",
            "confidence": 0.9594
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.26,
            "confidence": 0.6766
          },
          "data_quality": {
            "data_quality_score": 0.5,
            "anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          },
          "situational_anomaly": true,
          "anomaly": {
            "data_quality_anomaly": true,
            "data_quality_score": 0.5,
            "situational_anomaly": true,
            "reasons": [
              "conflicting_injury_count",
              "conflicting_location",
              "conflicting_road_segment",
              "dq_model_score:0.02"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "MEDIUM",
          "suggested_needs_human_review": true,
          "recommended_resource_type": "ambulance",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.55,
            "HIGH": 0.15,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:74a1429330e0aa5ebb26716f66fb5ed11faa45b173b785b94073ec14eb1411c9",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "human_required"
        },
        "overall_confidence": 0.5,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "ambulance"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Laya recommended human review for this incident.",
          "Data-quality anomaly detected: conflicting_injury_count, conflicting_location, conflicting_road_segment, dq_model_score:0.02.",
          "Overall confidence 0.50 below gate 0.60; case routed to human review.",
          "Case routed to human review."
        ],
        "decision_time_simulated": "2026-09-27T10:00:02Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9594,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.26,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.5,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            }
          ],
          "clause_id": "R-DATA-QUALITY-HOLD-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.50] + [laya_advisory 0.55] -> CLAUSE R-DATA-QUALITY-HOLD-01"
        }
      }
    }
  },
  {
    "id": "flood",
    "title": "Urban flooding",
    "place": "East Peshawar",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "east",
        "lat": 34.019,
        "lon": 71.613,
        "note": "Standing water was reported across two lanes.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "AUTO_APPROVED",
      "priority": "HIGH",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0
        },
        "mean_veracity": 1.0,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0
        }
      },
      "matched_rules": [
        "R-AUTO-APPROVE-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "HIGH",
          "confidence": 0.9556
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.35,
          "confidence": 0.8152
        },
        "data_quality": {
          "data_quality_score": 0.291676637861185,
          "anomaly": false,
          "reasons": [
            "dq_model_score:0.29"
          ]
        },
        "situational_anomaly": false,
        "anomaly": {
          "data_quality_anomaly": false,
          "data_quality_score": 0.291676637861185,
          "situational_anomaly": false,
          "reasons": [
            "dq_model_score:0.29"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "HIGH",
        "suggested_needs_human_review": false,
        "recommended_resource_type": "flood_response_unit",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.15,
          "HIGH": 0.55,
          "CRITICAL": 0.15
        },
        "state_hash": "sha256:2153f93e995827b98fd8ded4c3d64a120ca9fa4b9b693133d698fd59801ab4a1",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "laya_proposed"
      },
      "overall_confidence": 0.708323362138815,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "flood_response_unit"
      ],
      "assigned_resource_ids": [
        "W-01"
      ],
      "available_resource_ids": [],
      "reasons": [
        "Automated decision approved at HIGH priority."
      ],
      "decision_time_simulated": "2026-09-27T10:00:01Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9556,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.35,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.291676637861185,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "positive",
            "source": "laya_advisory"
          },
          {
            "label": "resource_scarcity",
            "score": 0.0,
            "direction": "neutral",
            "source": "resource_pool"
          }
        ],
        "clause_id": "R-AUTO-APPROVE-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.35] - [data_quality_risk 0.29] + [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-AUTO-APPROVE-01"
      }
    },
    "previews": {
      "W-01": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "CONTENTION_ESCALATION",
        "priority": "HIGH",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-AUTO-APPROVE-01",
          "R-CONTENTION-ESCALATE-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "HIGH",
            "confidence": 0.9556
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.35,
            "confidence": 0.8152
          },
          "data_quality": {
            "data_quality_score": 0.291676637861185,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.29"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.291676637861185,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.29"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "HIGH",
          "suggested_needs_human_review": false,
          "recommended_resource_type": "flood_response_unit",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.15,
            "HIGH": 0.55,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:2153f93e995827b98fd8ded4c3d64a120ca9fa4b9b693133d698fd59801ab4a1",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "laya_proposed"
        },
        "overall_confidence": 0.708323362138815,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "flood_response_unit"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Required resources unavailable; contention escalation instead of a false successful allocation."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9556,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.35,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.291676637861185,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            },
            {
              "label": "resource_scarcity",
              "score": 1.0,
              "direction": "negative",
              "source": "resource_pool"
            }
          ],
          "clause_id": "R-CONTENTION-ESCALATE-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.35] - [data_quality_risk 0.29] + [laya_advisory 0.55] - [resource_scarcity 1.00] -> CLAUSE R-CONTENTION-ESCALATE-01"
        }
      }
    }
  },
  {
    "id": "traffic",
    "title": "Traffic congestion",
    "place": "University Road",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "central",
        "lat": 34.005,
        "lon": 71.551,
        "note": "Traffic has backed up around a blocked lane.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "AUTO_APPROVED",
      "priority": "MEDIUM",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0
        },
        "mean_veracity": 1.0,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0
        }
      },
      "matched_rules": [
        "R-AUTO-APPROVE-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "MEDIUM",
          "confidence": 0.9594
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.26,
          "confidence": 0.7036
        },
        "data_quality": {
          "data_quality_score": 0.1051176959604632,
          "anomaly": false,
          "reasons": [
            "dq_model_score:0.11"
          ]
        },
        "situational_anomaly": false,
        "anomaly": {
          "data_quality_anomaly": false,
          "data_quality_score": 0.1051176959604632,
          "situational_anomaly": false,
          "reasons": [
            "dq_model_score:0.11"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "MEDIUM",
        "suggested_needs_human_review": false,
        "recommended_resource_type": "traffic_management_unit",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.55,
          "HIGH": 0.15,
          "CRITICAL": 0.15
        },
        "state_hash": "sha256:ed2a925b5f0df8196b8b08d3ba1d472d1d59e6c13c049734566189a5cbee8a60",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "laya_proposed"
      },
      "overall_confidence": 0.7036,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "traffic_management_unit"
      ],
      "assigned_resource_ids": [
        "T-01"
      ],
      "available_resource_ids": [],
      "reasons": [
        "Automated decision approved at MEDIUM priority."
      ],
      "decision_time_simulated": "2026-09-27T10:00:01Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9594,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.26,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.1051176959604632,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "positive",
            "source": "laya_advisory"
          },
          {
            "label": "resource_scarcity",
            "score": 0.0,
            "direction": "neutral",
            "source": "resource_pool"
          }
        ],
        "clause_id": "R-AUTO-APPROVE-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.11] + [laya_advisory 0.55] ~ [resource_scarcity 0.00] -> CLAUSE R-AUTO-APPROVE-01"
      }
    },
    "previews": {
      "T-01": {
        "decision_id": "dec-000001",
        "incident_id": "inc-00001",
        "state": "CONTENTION_ESCALATION",
        "priority": "MEDIUM",
        "policy_id": "city-priority-policy",
        "policy_version": "0.1.0",
        "policy_position": "RESPONSE_TIME",
        "objective_weights": {
          "response_time": 1.0,
          "equity": 0.0,
          "emissions": 0.0
        },
        "trust": {
          "source_scores": {
            "sensor-auto-01": 1.0
          },
          "mean_veracity": 1.0,
          "flagged_sources": [],
          "availability": {
            "sensor-auto-01": 1.0
          }
        },
        "matched_rules": [
          "R-AUTO-APPROVE-01",
          "R-CONTENTION-ESCALATE-01"
        ],
        "signals": {
          "severity": {
            "status": "ok",
            "prediction": "MEDIUM",
            "confidence": 0.9594
          },
          "traffic": {
            "status": "ok",
            "predicted_congestion_delta": 0.26,
            "confidence": 0.7036
          },
          "data_quality": {
            "data_quality_score": 0.1051176959604632,
            "anomaly": false,
            "reasons": [
              "dq_model_score:0.11"
            ]
          },
          "situational_anomaly": false,
          "anomaly": {
            "data_quality_anomaly": false,
            "data_quality_score": 0.1051176959604632,
            "situational_anomaly": false,
            "reasons": [
              "dq_model_score:0.11"
            ]
          }
        },
        "laya": {
          "status": "ok",
          "checkpoint": "aac6fef/laya-typed-decisions-mlx",
          "router_model": "typed-decisions",
          "device": "mps",
          "suggested_priority": "MEDIUM",
          "suggested_needs_human_review": false,
          "recommended_resource_type": "traffic_management_unit",
          "answer_confidence_priority": 0.55,
          "distribution": {
            "LOW": 0.15,
            "MEDIUM": 0.55,
            "HIGH": 0.15,
            "CRITICAL": 0.15
          },
          "state_hash": "sha256:ed2a925b5f0df8196b8b08d3ba1d472d1d59e6c13c049734566189a5cbee8a60",
          "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
          "guardrail_applied": true,
          "final_decision_source": "laya_proposed"
        },
        "overall_confidence": 0.7036,
        "laya_answer_confidence": 0.55,
        "recommended_resources": [
          "traffic_management_unit"
        ],
        "assigned_resource_ids": [],
        "available_resource_ids": [],
        "reasons": [
          "Required resources unavailable; contention escalation instead of a false successful allocation."
        ],
        "decision_time_simulated": "2026-09-27T10:00:01Z",
        "dry_run": false,
        "override": null,
        "lineage": {
          "terms": [
            {
              "label": "severity_model",
              "score": 0.9594,
              "direction": "positive",
              "source": "severity_model"
            },
            {
              "label": "traffic_congestion",
              "score": 0.26,
              "direction": "positive",
              "source": "traffic_model"
            },
            {
              "label": "data_quality_risk",
              "score": 0.1051176959604632,
              "direction": "negative",
              "source": "anomaly_detector"
            },
            {
              "label": "laya_advisory",
              "score": 0.55,
              "direction": "positive",
              "source": "laya_advisory"
            },
            {
              "label": "resource_scarcity",
              "score": 1.0,
              "direction": "negative",
              "source": "resource_pool"
            }
          ],
          "clause_id": "R-CONTENTION-ESCALATE-01",
          "expression": "+ [severity_model 0.96] + [traffic_congestion 0.26] - [data_quality_risk 0.11] + [laya_advisory 0.55] - [resource_scarcity 1.00] -> CLAUSE R-CONTENTION-ESCALATE-01"
        }
      }
    }
  },
  {
    "id": "exhausted",
    "title": "Ambulances unavailable",
    "place": "Grand Trunk Road",
    "reports": [
      {
        "id": "evt-000001",
        "source": "sensor-auto-01",
        "time": "2026-09-27T10:00:01+00:00",
        "zone": "central",
        "lat": 34.012,
        "lon": 71.586,
        "note": "Two lanes are blocked after a collision. Both fixture ambulances are offline.",
        "validation": "soft_flagged"
      }
    ],
    "fleet": [
      {
        "resource_id": "A-01",
        "type": "ambulance",
        "zone": "central",
        "status": "offline",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.567,
        "eco_score": 0.8,
        "base": "Cantonment fixture base"
      },
      {
        "resource_id": "A-02",
        "type": "ambulance",
        "zone": "central",
        "status": "offline",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.572,
        "eco_score": 0.6,
        "base": "Central reserve fixture base"
      },
      {
        "resource_id": "F-01",
        "type": "fire_truck",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.008,
        "lon": 71.567,
        "eco_score": 0.7,
        "base": "Central fire fixture base"
      },
      {
        "resource_id": "W-01",
        "type": "flood_response_unit",
        "zone": "east",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.015,
        "lon": 71.601,
        "eco_score": 0.5,
        "base": "East flood fixture base"
      },
      {
        "resource_id": "T-01",
        "type": "traffic_management_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.009,
        "lon": 71.573,
        "eco_score": 0.5,
        "base": "Central traffic fixture base"
      },
      {
        "resource_id": "P-01",
        "type": "police_unit",
        "zone": "central",
        "status": "available",
        "assigned_incident_id": null,
        "lat": 34.012,
        "lon": 71.579,
        "eco_score": 0.5,
        "base": "Central police fixture base"
      }
    ],
    "decision": {
      "decision_id": "dec-000001",
      "incident_id": "inc-00001",
      "state": "HOLD_FOR_HUMAN",
      "priority": "HIGH",
      "policy_id": "city-priority-policy",
      "policy_version": "0.1.0",
      "policy_position": "RESPONSE_TIME",
      "objective_weights": {
        "response_time": 1.0,
        "equity": 0.0,
        "emissions": 0.0
      },
      "trust": {
        "source_scores": {
          "sensor-auto-01": 1.0
        },
        "mean_veracity": 1.0,
        "flagged_sources": [],
        "availability": {
          "sensor-auto-01": 1.0
        }
      },
      "matched_rules": [
        "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
        "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
        "R-LAYA-HUMAN-REVIEW-SUGGESTED-01"
      ],
      "signals": {
        "severity": {
          "status": "ok",
          "prediction": "CRITICAL",
          "confidence": 0.9569
        },
        "traffic": {
          "status": "ok",
          "predicted_congestion_delta": 0.47,
          "confidence": 0.8082
        },
        "data_quality": {
          "data_quality_score": 0.08601636350275958,
          "anomaly": false,
          "reasons": [
            "dq_model_score:0.09"
          ]
        },
        "situational_anomaly": false,
        "anomaly": {
          "data_quality_anomaly": false,
          "data_quality_score": 0.08601636350275958,
          "situational_anomaly": false,
          "reasons": [
            "dq_model_score:0.09"
          ]
        }
      },
      "laya": {
        "status": "ok",
        "checkpoint": "aac6fef/laya-typed-decisions-mlx",
        "router_model": "typed-decisions",
        "device": "mps",
        "suggested_priority": "CRITICAL",
        "suggested_needs_human_review": true,
        "recommended_resource_type": "ambulance",
        "answer_confidence_priority": 0.55,
        "distribution": {
          "LOW": 0.15,
          "MEDIUM": 0.15,
          "HIGH": 0.15,
          "CRITICAL": 0.55
        },
        "state_hash": "sha256:67bf86734a308622958886bec01b19ffd84bef94f908f0ab3e8143f88aa614d5",
        "questions_hash": "sha256:b0e7795ce0ac4bea7338fd3c3debd6cc5ad915dd86f908dd019047b20fbea221",
        "guardrail_applied": true,
        "final_decision_source": "human_required"
      },
      "overall_confidence": 0.8082,
      "laya_answer_confidence": 0.55,
      "recommended_resources": [
        "ambulance"
      ],
      "assigned_resource_ids": [],
      "available_resource_ids": [],
      "reasons": [
        "Policy invariant 5 requires two independent supporting model signals for CRITICAL.",
        "Laya suggested CRITICAL, but fewer than two independent upstream model signals crossed their CRITICAL threshold.",
        "Laya recommended human review for this incident.",
        "Case routed to human review."
      ],
      "decision_time_simulated": "2026-09-27T10:00:01Z",
      "dry_run": false,
      "override": null,
      "lineage": {
        "terms": [
          {
            "label": "severity_model",
            "score": 0.9569,
            "direction": "positive",
            "source": "severity_model"
          },
          {
            "label": "traffic_congestion",
            "score": 0.47,
            "direction": "positive",
            "source": "traffic_model"
          },
          {
            "label": "data_quality_risk",
            "score": 0.08601636350275958,
            "direction": "negative",
            "source": "anomaly_detector"
          },
          {
            "label": "laya_advisory",
            "score": 0.55,
            "direction": "negative",
            "source": "laya_advisory"
          }
        ],
        "clause_id": "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
        "expression": "+ [severity_model 0.96] + [traffic_congestion 0.47] - [data_quality_risk 0.09] - [laya_advisory 0.55] -> CLAUSE R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
      }
    },
    "previews": {}
  }
];
