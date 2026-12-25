"""The standalone demo must replay the in-area Peshawar recording, not the legacy London one."""
import json
import os

from evidence_workbench import geography, run_demo
from evidence_workbench.config import ROOT
from evidence_workbench.transport import engine_client
from jevcity.geo import (
    DEFAULT_SERVICE_RADIUS_KM, MAX_ZONE_OFFSET_KM, SERVICE_CENTRE, ZONE_CENTROIDS, haversine_km)

UNIQUE_IDS = 'Unique replay and injection event IDs'


def test_demo_default_recording_is_peshawar_v5():
    assert run_demo.RECORDING == geography.RECORDING == 'sim-session-peshawar-v5.jsonl'
    assert run_demo.collect.__kwdefaults__['recording'] == geography.RECORDING


def test_default_recording_lies_inside_service_area():
    path = ROOT / 'datasets/jevcity' / run_demo.RECORDING
    assert path.is_file()
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    assert rows
    centroids = {zone.value: point for zone, point in ZONE_CENTROIDS.items()}
    for row in rows:
        lat, lon = row['location']['lat'], row['location']['lon']
        assert haversine_km(*SERVICE_CENTRE, lat, lon) <= DEFAULT_SERVICE_RADIUS_KM, row['event_id']
        zone = centroids[row['location']['zone']]
        assert haversine_km(*zone, lat, lon) <= MAX_ZONE_OFFSET_KM, row['event_id']


def test_collect_checks_unique_event_ids_for_default_recording(monkeypatch):
    for key, value in (('JEVCITY_AUDIT_PATH', ':memory:'), ('JEVCITY_FEED_MODE', 'mock'),
                       ('JEVCITY_RATE_LIMIT', '0')):
        monkeypatch.setenv(key, value)
    from jevcity.api.app import build_engine, create_app
    from jevcity.schemas import FeedMode, LayaMode
    engine = build_engine(mode=LayaMode.MOCK, audit_path=':memory:', feed_mode=FeedMode.MOCK)
    token = os.environ.get('ADIP_API_TOKEN')
    headers = {'Authorization': 'Bearer ' + token} if token else {}
    with engine_client(create_app(engine), headers=headers) as client:
        report = run_demo.collect(client, engine, ROOT, 'mock')
    checks = {c['name']: c for c in report['checks']}
    assert UNIQUE_IDS in checks and checks[UNIQUE_IDS]['passed'] is True
    assert report['dataset']['file'] == 'datasets/jevcity/' + geography.RECORDING
