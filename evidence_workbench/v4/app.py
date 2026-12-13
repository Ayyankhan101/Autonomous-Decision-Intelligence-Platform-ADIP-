"""Single local ADIP workbench entry point; no external dispatch connections."""
from __future__ import annotations
import argparse
import json
import os
import secrets
import sys
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from typing import Literal
from .service import Workbench
from evidence_workbench.geography import RECORDING, prepare_recording
from evidence_workbench.config import ROOT, OUTPUT, HOST, PORT, road_path, isolate_environment
from evidence_workbench.transport import engine_client

HERE = Path(__file__).resolve().parent

class Approval(BaseModel):
    model_config = ConfigDict(extra='forbid')
    decision_id: str = Field(min_length=1,max_length=100)
    operator: str = Field(min_length=1,max_length=100)
    reason: str = Field(min_length=1,max_length=1000)
    context: Literal['SCENE_REPORT','COMMAND_ORDER','ROAD_CONDITION','SENSOR_FAILURE','EXTERNAL_AGENCY','OTHER']
    confirmed: StrictBool
    selection_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class Scenario(BaseModel):
    model_config = ConfigDict(extra='forbid')
    incident_type: Literal['accident','fire','flood','traffic_spike']
    zone: Literal['north','south','east','west','central']
    severity: Literal['minor','moderate','severe']
    multi_report: bool = False

class Sandbox(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scenario: Literal['remove_one_ambulance','second_emergency']


def make_app(mode='mock', port=8212, output=OUTPUT, builder=None, route_aware=False):
    if builder is None:
        def builder():
            isolate_environment()
            from jevcity.api.app import build_engine, create_app
            from jevcity.schemas import FeedMode, LayaMode
            from evidence_workbench.run_demo import collect
            from evidence_workbench.diagnostics import analyze
            engine = build_engine(mode=LayaMode(mode),audit_path=':memory:',feed_mode=FeedMode.MOCK)
            headers = {'Authorization':'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
            with engine_client(create_app(engine),headers=headers) as client:
                manifest = prepare_recording(ROOT)
                report=collect(client,engine,ROOT,mode,recording=RECORDING)
                report['geography']=manifest
                report['diagnostics']=analyze(report)
                if route_aware:
                    from evidence_workbench.allocation import RouteAllocator
                    from evidence_workbench.routing import load_graph
                    if not hasattr(engine, 'override_route_selector'):
                        raise RuntimeError('Route-aware engine patch missing')
                    graph = load_graph(road_path(ROOT))
                    if graph.source_kind != 'osm_shared_node_ids':
                        raise RuntimeError('Route-aware mode requires OSM topology')
                    engine.override_route_selector = RouteAllocator(graph)
                yield Workbench(client,engine,report,output)
    @asynccontextmanager
    async def lifespan(app):
        from contextlib import contextmanager
        with contextmanager(builder)() as service:
            app.state.service=service
            app.state.session_token = secrets.token_urlsafe(32)
            try:
                yield
            finally:
                app.state.session_token = None
    app=FastAPI(title='ADIP 5 Command',docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan)
    @app.middleware('http')
    async def local(request:Request, call_next):
        # No CORS; restrict Host to avoid DNS rebinding and require per-session token for writes.
        hosts = request.headers.getlist('host')
        origins = request.headers.getlist('origin')
        tokens = request.headers.getlist('x-adip-token')
        token = getattr(request.app.state, 'session_token', None)
        if len(hosts) != 1 or hosts[0] not in {f'127.0.0.1:{port}', f'localhost:{port}'}:
            response = JSONResponse({'detail': 'Local host required'}, status_code=403)
        elif request.method not in {'GET', 'HEAD', 'OPTIONS'} and (
            origins != [f'http://{hosts[0]}'] or len(tokens) != 1 or token is None
            or not secrets.compare_digest(tokens[0].encode('utf-8'), token.encode('ascii'))
        ):
            response = JSONResponse({'detail': 'Invalid local session or origin'}, status_code=403)
        else:
            response = await call_next(request)
        response.headers['Cache-Control']='no-store'
        response.headers['X-Content-Type-Options']='nosniff'
        ancestors = "'self'" if request.url.path == '/city' else "'none'"
        response.headers['Content-Security-Policy'] = ("default-src 'self'; script-src 'self'; style-src 'self'; "
            "img-src 'self' data:; frame-src 'self'; frame-ancestors " + ancestors + "; base-uri 'none'")
        return response
    @app.get('/')
    def index(): return FileResponse(HERE/'index.html')
    @app.get('/app.js')
    def js(): return FileResponse(HERE/'app.js',media_type='application/javascript')
    @app.get('/ui-core.js')
    def ui_core(): return FileResponse(HERE/'ui-core.js',media_type='application/javascript')
    @app.get('/style.css')
    def css(): return FileResponse(HERE/'style.css',media_type='text/css')
    @app.get('/dashboard.css')
    def dashboard_css(): return FileResponse(HERE/'dashboard.css', media_type='text/css')
    @app.get('/ui-styles/{name}')
    def ui_style(name: str):
        # Fixed assets only: no user-controlled filesystem paths.
        if name not in {
            'dashboard-base.css', 'city-base.css', 'ui-theme.css',
            'dashboard-layout.css', 'dashboard-features.css',
            'city-layout.css', 'city-accessibility.css',
        }:
            raise HTTPException(404, 'Unknown UI stylesheet')
        return FileResponse(HERE / name, media_type='text/css')
    @app.get('/research/summary')
    def research_summary():
        from evidence_workbench.dashboard import research_summary
        return research_summary(output)
    @app.get('/state')
    def state():
        s=app.state.service
        with s.lock:return {**s.evidence(), 'token':app.state.session_token}
    @app.get('/evidence.json')
    def evidence():
        s=app.state.service
        with s.lock:return s.evidence()
    @app.get('/preview/{did}')
    def preview(did:str): return app.state.service.preview(did)
    @app.post('/approve')
    def approve(body:Approval): return app.state.service.assign(body.decision_id,body.operator,body.reason,body.context,body.confirmed,body.selection_sha256)
    @app.post('/scenario')
    def scenario(body: Scenario):
        return app.state.service.inject(body.model_dump())
    @app.post('/sandbox')
    def sandbox(body: Sandbox):
        return app.state.service.sandbox(body.scenario)
    @app.get('/route-plan')
    def route_plan(incident_id: str, congestion: float = 1.0, closed_way: int | None = None):
        from evidence_workbench.routing import load_graph, plan
        service = app.state.service
        try:
            topology = road_path(ROOT)
            graph = load_graph(topology if topology.is_file() else ROOT / 'dashboard/src/data/peshawarRoads.ts')
        except (OSError, ValueError, KeyError, IndexError) as exc:
            raise HTTPException(503, 'Simulation road geometry unavailable') from exc
        with service.lock:
            try:
                return plan(service.current(), incident_id, graph, congestion,
                            () if closed_way is None else (closed_way,))
            except KeyError as exc:
                raise HTTPException(404, 'Unknown incident') from exc
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
    @app.get('/research')
    def research():
        reports = {}
        for name in ('benchmark-v5.json','benchmark-v3.json','benchmark-v4.json',
                     'stress-v4.json','stress-v5-mock.json','stress-v5-live.json','review-benchmark.json'):
            # Keep the legacy report keys; unreadable reports remain unavailable.
            # Reject non-object, non-finite or invalid-Unicode JSON before response encoding.
            try:
                report = json.loads((output / name).read_text(encoding='utf-8'))
                if not isinstance(report, dict):
                    raise ValueError('Expected report object')
                json.dumps(report, allow_nan=False, ensure_ascii=False).encode('utf-8')
            except (OSError, ValueError, RecursionError):
                report = None
            reports[name] = report
        return reports
    from evidence_workbench.city import mount_city
    mount_city(app, ROOT, HERE)
    return app


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--mode',choices=['mock','live'],default='mock');p.add_argument('--port',type=int,default=PORT);p.add_argument('--route-aware',action='store_true',help='Opt-in reviewed primary resource route selection');a=p.parse_args()
    if not 1<=a.port<=65535:p.error('Invalid port')
    if a.mode=='live' and (sys.platform!='darwin' or os.uname().machine!='arm64'):p.error('Live mode requires Apple Silicon')
    isolate_environment()
    sys.path.insert(0,str(ROOT));sys.path.insert(0,str(HERE.parent))
    import uvicorn
    print(f'ADIP 5 | {a.mode.upper()} inference | isolated simulation | http://127.0.0.1:{a.port}',flush=True)
    uvicorn.run(make_app(a.mode,a.port,route_aware=a.route_aware),host=HOST,port=a.port)

if __name__=='__main__':main()
