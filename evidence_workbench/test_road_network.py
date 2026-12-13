import json
import pytest
from evidence_workbench.road_network import osm_ways, inspect
from evidence_workbench.routing import Graph, load_graph


def node(n,x,z):return {'type':'node','id':n,'lat':34.008-z/95,'lon':71.578+x/95}
def way(n,refs,cls='residential',**tags):return {'type':'way','id':n,'nodes':refs,'tags':{'highway':cls,**tags}}
def data(*elements):return {'elements':list(elements)}
def graph(*elements):return Graph(osm_ways(data(*elements)),source_kind='osm_shared_node_ids')


def test_short_segments_and_real_junction():
    g=graph(node(1,0,0),node(2,.01,0),node(3,.02,0),node(4,.01,.02),way(1,[1,2,3]),way(2,[2,4]))
    assert g.topology()['components']==1 and len(g.nodes)==4
    assert g.route((0,0),(.01,.02))['status']=='ok'


def test_coincident_distinct_node_ids_not_joined():
    g=graph(node(1,0,0),node(2,1,0),node(3,1,0),node(4,2,0),way(1,[1,2]),way(2,[3,4]))
    assert g.topology()['components']==2
    assert g.route((0,0),(2,0))['status']=='disconnected'


def test_clipping_no_invented_bridge():
    g=graph(node(1,0,0),node(2,1,0),node(3,20,0),node(4,2,0),node(5,3,0),way(1,[1,2,3,4,5]))
    assert g.topology()['components']==2


def test_missing_node_and_partial_response_rejected():
    with pytest.raises(ValueError):osm_ways(data(node(1,0,0),way(1,[1,2])))
    with pytest.raises(ValueError):osm_ways({'elements':[],'remark':'timeout'})


def test_private_road_excluded_and_closure():
    g=graph(node(1,0,0),node(2,1,0),node(3,2,0),way(1,[1,2]),way(2,[2,3],access='private'))
    assert g.way_ids=={1}
    assert g.route((0,0),(1,0),closed=[1])['status']=='disconnected'


def test_json_load_and_provenance(tmp_path):
    p=tmp_path/'roads.json';p.write_text(json.dumps(data(node(1,0,0),node(2,1,0),way(1,[1,2]))))
    g=load_graph(p);report=inspect(p.read_bytes())
    assert g.source_kind=='osm_shared_node_ids' and report['sha256']==g.source_hash
    assert report['largest_component_fraction']==1
