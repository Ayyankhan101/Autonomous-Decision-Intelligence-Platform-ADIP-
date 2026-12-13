"""Shared local-only ADIP configuration. No secrets or external service URLs."""
import os
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
ROOT = PACKAGE.parent
OUTPUT = PACKAGE / 'proof-output'
ROAD_NAME = 'peshawar-road-network.json'
BUILDING_NAME = 'peshawar-buildings.json'
ROAD_PATH = OUTPUT / ROAD_NAME
BUILDING_PATH = OUTPUT / BUILDING_NAME
HOST = '127.0.0.1'
PORT = 8213


def isolate_environment():
    # Must precede JevCity import: its legacy module-level app uses these settings.
    os.environ.update(JEVCITY_AUDIT_PATH=':memory:', JEVCITY_FEED_MODE='mock', JEVCITY_RATE_LIMIT='0')
