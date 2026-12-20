"""Reject inconsistent inventory before any engine mutation."""
import copy

import pytest
from fastapi import HTTPException

from evidence_workbench.allocation import selection
from evidence_workbench.test_allocation import graph, snapshot
from evidence_workbench.v4.service import candidate
from evidence_workbench.v4.test_workbench import work


FAULTS = ('duplicate_incident', 'duplicate_decision', 'duplicate_resource',
          'orphan_decision', 'claimed_available', 'duplicate_claim')


def corrupt(s, fault):
    incidents = s['incidents']['incidents']
    decisions = s['decisions']['decisions']
    fleet = s['resources']['resources']
    if fault == 'duplicate_incident':
        incidents.append(copy.deepcopy(incidents[0]))
    elif fault == 'duplicate_decision':
        decisions.append(copy.deepcopy(decisions[0]))
    elif fault == 'duplicate_resource':
        fleet.append(copy.deepcopy(fleet[0]))
    elif fault == 'orphan_decision':
        decisions.append(dict(decisions[0], decision_id='orphan', incident_id='missing'))
    elif fault == 'claimed_available':
        incidents.append(dict(incidents[0], incident_id='other', assigned_resource_ids=['a1']))
    elif fault == 'duplicate_claim':
        for iid in ('other', 'another'):
            incidents.append(dict(incidents[0], incident_id=iid, assigned_resource_ids=['a1']))
        fleet[0].update(status='assigned', assigned_incident_id='other')


@pytest.mark.parametrize('fault', FAULTS)
def test_workbench_rejects_before_mutation(tmp_path, fault):
    s = work(tmp_path)
    corrupt(s.client.s, fault)
    before = copy.deepcopy(s.client.s)
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'operator', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409
    assert s.client.calls == 0 and s.client.s == before


@pytest.mark.parametrize('fault', FAULTS)
def test_route_allocator_rejects_inconsistent_inventory(fault):
    s = snapshot()
    corrupt(s, fault)
    before = copy.deepcopy(s)
    with pytest.raises(ValueError):
        selection(s, 'd1', graph())
    assert s == before


def test_valid_inventory_remains_read_only():
    s = snapshot()
    before = copy.deepcopy(s)
    assert candidate(s, 'd1')[0]['decision_id'] == 'd1'
    assert selection(s, 'd1', graph())['selected_resource_id'] == 'a2'
    assert s == before


def test_resolved_historical_claim_is_not_active():
    s = snapshot()
    i = s['incidents']['incidents'][0]
    s['incidents']['incidents'].append(dict(i, incident_id='old', lifecycle='resolved',
                                            assigned_resource_ids=['a2']))
    assert candidate(s, 'd1')[0]['decision_id'] == 'd1'
    assert selection(s, 'd1', graph())['selected_resource_id'] == 'a2'
