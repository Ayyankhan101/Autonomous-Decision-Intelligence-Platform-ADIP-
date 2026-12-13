import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from evidence_workbench.buildings import convert, height, triangulate, window
from evidence_workbench.test_city import app_fixture


def test_concave_polygon():
    p=[(0,0),(3,0),(3,3),(1,1),(0,3)]
    assert len(triangulate(p))==9
    assert len(triangulate(list(reversed(p))))==9

@pytest.mark.parametrize('points',[[(0,0),(1,0),(2,0)],[(0,0),(1,0),(1,0)],[(0,0),(1,1),(0,1),(1,0)]])
def test_invalid_ring(points):
    assert triangulate(points) is None

@pytest.mark.parametrize('tags,expected',[({'height':'15 m'},(15,'osm_height')),({'building:levels':'4'},(12,'levels_estimate')),({'height':'garbage'},(6,'default_estimate')),({'height':'999'},(6,'default_estimate'))])
def test_height(tags,expected):
    assert height(tags)==expected


def make_data(tmp_path):
    xml=tmp_path/'sample.osm';xml.write_text('''<osm><node id="1" lat="34.008" lon="71.578"/><node id="2" lat="34.008" lon="71.5783"/><node id="3" lat="34.0082" lon="71.5783"/><node id="4" lat="34.0082" lon="71.578"/><way id="101"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="yes"/><tag k="building:levels" v="3"/></way><way id="102"><nd ref="1"/><nd ref="2"/><nd ref="99"/><nd ref="1"/><tag k="building" v="yes"/></way></osm>''')
    rows,skipped=convert(xml);assert len(rows)==1 and skipped==1 and rows[0]['height_m']==9
    return {'schema':'adip.buildings.v1','source':{'license':'ODbL'},'skipped':skipped,'buildings':rows}


def test_extract_window(tmp_path):
    data=make_data(tmp_path);p=tmp_path/'b.json';p.write_text(json.dumps(data));r=window(p,0,0,1);assert r['available'] and len(r['buildings'])==1
    assert window(p,8,8,1)['buildings']==[]
    assert window(p.with_name('missing.json'),0,0,1)['available'] is False
    with pytest.raises(ValueError):window(p,0,0,9)


def test_endpoint_read_only(tmp_path):
    app,s=app_fixture(tmp_path);c=TestClient(app);before=json.dumps(s,sort_keys=True)
    assert c.get('/city/buildings').json()['available'] is False
    p=tmp_path/'evidence_workbench/proof-output/peshawar-buildings.json';p.write_text(json.dumps(make_data(tmp_path)))
    r=c.get('/city/buildings');assert r.status_code==200 and len(r.json()['buildings'])==1
    assert c.get('/city/buildings?radius=999').status_code==422
    assert c.post('/city/buildings').status_code==405
    assert json.dumps(s,sort_keys=True)==before
    assert len(c.get('/city/geometry').json()['major_segments'])==4
