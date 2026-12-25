from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.db import get_session

router = APIRouter(prefix="/api", tags=["health"])


class HealthOut(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    build_sha: str
    db: Literal["ok", "error"]


@router.get(
    "/health", responses={503: {"model": HealthOut, "description": "The database isn't working"}}
)
def health(
    response: Response,
    session: Annotated[Session, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> HealthOut:
    try:
        session.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
        response.status_code = 503  # so the container healthcheck fails too
    return HealthOut(
        status="ok" if db_ok else "degraded",
        version=settings.app_version,
        build_sha=settings.build_sha,
        db="ok" if db_ok else "error",
    )
