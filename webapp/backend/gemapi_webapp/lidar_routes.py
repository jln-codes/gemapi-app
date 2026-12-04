"""Accès individuel aux masques et au renderer interne de l'instance."""
from fastapi import Request
from starlette.concurrency import run_in_threadpool

from . import lidar_distribution as delivery
from .environment_routes import session_read
from .lidar_masks_http import lidar_mask_response, read_lidar_mask_request
from .patrimoine_geometries import lidar_extents

ROOT = "/api/lidar"
OPEN_LIDAR = {("GET", ROOT + "/policy"), ("POST", ROOT + "/masks/v1"),
              ("POST", ROOT + "/blocks/v1/plan"), ("POST", ROOT + "/blocks/v1/read")}


def policy():
    return {"contract_version": 1, "policy_version": 1, "buffer_m": 25}


def register_lidar_routes(app, auth):
    @app.get(ROOT + "/policy")
    def carte_lidar_policy(request: Request):
        return session_read(auth, request, lambda db: policy())

    @app.get(ROOT + "/emprises")
    def carte_lidar_emprises(request: Request):
        return session_read(auth, request, lidar_extents)

    @app.post(ROOT + "/masks/v1")
    async def carte_lidar_masks(request: Request):
        auth.same_origin(request)
        selection = await read_lidar_mask_request(request)
        return await run_in_threadpool(session_read, auth, request,
            lambda db: lidar_mask_response(db.db, selection, schema=db.schema_name))

    async def distribute(request, model, action):
        auth.same_origin(request)
        await run_in_threadpool(session_read, auth, request, lambda db: None)
        selection = await delivery.read_lidar_distribution_request(request, model)
        def resolve(selection, radius):
            return session_read(auth, request, lambda db: delivery.authorized_masks(db, selection, radius))
        return await action(request, selection, current_policy=policy, resolve=resolve)

    @app.post(ROOT + "/blocks/v1/plan")
    async def carte_lidar_plan(request: Request):
        return await distribute(request, delivery.LidarPlanRequest, delivery.lidar_plan_response)

    @app.post(ROOT + "/blocks/v1/read")
    async def carte_lidar_bloc(request: Request):
        return await distribute(request, delivery.LidarReadRequest, delivery.lidar_block_response)
