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
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal
from .service import Workbench
from evidence_workbench.geography import RECORDING, prepare_recording

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUTPUT = HERE.parent / 'proof-output'

class Approval(BaseModel):
    model_config = ConfigDict(extra='forbid')
    decision_id: str = Field(min_length=1,max_length=100)
    operator: str = Field(min_length=1,max_length=100)
    reason: str = Field(min_length=1,max_length=1000)
    context: Literal['SCENE_REPORT','COMMAND_ORDER','ROAD_CONDITION','SENSOR_FAILURE','EXTERNAL_AGENCY','OTHER']
    confirmed: bool


class Scenario(BaseModel):
    model_config = ConfigDict(extra='forbid')
    incident_type: Literal['accident','fire','flood','traffic_spike']
    zone: Literal['north','south','east','west','central']
    severity: Literal['minor','moderate','severe']
    multi_report: bool = False

class Sandbox(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scenario: Literal['remove_one_ambulance','second_emergency']


def make_app(mode='mock', port=8212, output=OUTPUT, builder=None):
    token = secrets.token_urlsafe(32)
    if builder is None:
        def builder():
            from fastapi.testclient import TestClient
            from jevcity.api.app import build_engine, create_app
            from jevcity.schemas import FeedMode, LayaMode
            from evidence_workbench.run_demo import collect
            from evidence_workbench.diagnostics import analyze
            engine = build_engine(mode=LayaMode(mode),audit_path=':memory:',feed_mode=FeedMode.MOCK)
            headers = {'Authorization':'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
            with TestClient(create_app(engine),headers=headers) as client:
                manifest = prepare_recording(ROOT)
                report=collect(client,engine,ROOT,mode,recording=RECORDING)
                report['geography']=manifest
                report['diagnostics']=analyze(report)
                yield Workbench(client,engine,report,output)
    @asynccontextmanager
    async def lifespan(app):
        from contextlib import contextmanager
        with contextmanager(builder)() as service:
            app.state.service=service
            yield
    app=FastAPI(title='ADIP 5 Command',docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan)
    @app.middleware('http')
    async def local(request:Request, call_next):
        # No CORS; restrict Host to avoid DNS rebinding and require per-session token for writes.
        if request.headers.get('host') not in {f'127.0.0.1:{port}',f'localhost:{port}'}:
            return JSONResponse({'detail':'Local host required'},status_code=403)
        if request.method=='POST' and (request.headers.get('origin') not in {f'http://127.0.0.1:{port}',f'http://localhost:{port}'} or not secrets.compare_digest(request.headers.get('x-adip-token',''),token)):
            return JSONResponse({'detail':'Invalid local session or origin'},status_code=403)
        response=await call_next(request)
        response.headers['Cache-Control']='no-store'
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
        return response
    @app.get('/')
    def index(): return FileResponse(HERE/'index.html')
    @app.get('/app.js')
    def js(): return FileResponse(HERE/'app.js',media_type='application/javascript')
    @app.get('/style.css')
    def css(): return FileResponse(HERE/'style.css',media_type='text/css')
    @app.get('/state')
    def state():
        s=app.state.service
        with s.lock:return {'token':token,**s.evidence()}
    @app.get('/evidence.json')
    def evidence():
        s=app.state.service
        with s.lock:return s.evidence()
    @app.get('/preview/{did}')
    def preview(did:str): return app.state.service.preview(did)
    @app.post('/approve')
    def approve(body:Approval): return app.state.service.assign(body.decision_id,body.operator,body.reason,body.context,body.confirmed)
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
            topology = ROOT / 'evidence_workbench/proof-output/peshawar-road-network.json'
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
        return {n:json.loads((output/n).read_text()) if (output/n).is_file() else None for n in ('benchmark-v3.json','benchmark-v4.json','stress-v4.json','stress-v5-mock.json','stress-v5-live.json','review-benchmark.json')}
    from evidence_workbench.city import mount_city
    mount_city(app, ROOT, HERE)
    return app


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--mode',choices=['mock','live'],default='mock');p.add_argument('--port',type=int,default=8213);a=p.parse_args()
    if a.mode=='live' and (sys.platform!='darwin' or os.uname().machine!='arm64'):p.error('Live mode requires Apple Silicon')
    os.environ.update(JEVCITY_AUDIT_PATH=':memory:',JEVCITY_FEED_MODE='mock',JEVCITY_RATE_LIMIT='0')
    sys.path.insert(0,str(ROOT));sys.path.insert(0,str(HERE.parent))
    import uvicorn
    print(f'ADIP 5 | {a.mode.upper()} inference | isolated simulation | http://127.0.0.1:{a.port}',flush=True)
    uvicorn.run(make_app(a.mode,a.port),host='127.0.0.1',port=a.port)

if __name__=='__main__':main()
