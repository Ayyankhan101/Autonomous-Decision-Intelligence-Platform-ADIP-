"""Synchronous service bridge to the private ASGI engine, without TestClient.

A single portal owns the ASGI application's lifespan and HTTPX async client.
Existing engine API validation, auth, serialization and error responses remain intact.
No TCP listener or network fallback is created by this transport.
"""
from contextlib import contextmanager
from functools import partial

import httpx
from anyio.from_thread import start_blocking_portal


class EngineClient:
    def __init__(self, portal, client):
        self._portal = portal
        self._client = client

    def request(self, method, path, **kwargs):
        # The workbench uses only internal relative API paths.
        if not path.startswith('/api/') or path.startswith('//'):
            raise ValueError('Only private engine API paths are supported')
        return self._portal.call(partial(self._client.request, method, path, **kwargs))

    def get(self, path, **kwargs):
        return self.request('GET', path, **kwargs)

    def post(self, path, **kwargs):
        return self.request('POST', path, **kwargs)


@contextmanager
def engine_client(app, headers=None):
    with start_blocking_portal(backend='asyncio') as portal:
        with portal.wrap_async_context_manager(app.router.lifespan_context(app)):
            async def open_client():
                return httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url='http://adip-engine.internal',
                                         headers=headers or {}, trust_env=False)
            client = portal.call(open_client)
            try:
                yield EngineClient(portal, client)
            finally:
                portal.call(client.aclose)
