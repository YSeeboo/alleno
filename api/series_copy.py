from contextlib import contextmanager

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from api._errors import service_errors
from api.deps import get_current_user
from database import get_db
from models.jewelry import Jewelry
from models.part import Part
from models.user import User
from schemas.jewelry import JewelryResponse
from schemas.part import PartResponse
from schemas.series_copy import (
    JewelrySeriesCopyRow, PartSeriesCopyRow, SeriesCopyPreview, SeriesCopyRequest, SeriesCopyResult,
)
from services.series_copy import (
    SeriesRootChanged, SeriesRowError, SeriesSourceNotFound, batch_series_copy, preview_series_copy,
)


parts_router = APIRouter()
jewelries_router = APIRouter()


def _can_edit_jewelry_bom(user: User = Depends(get_current_user)) -> bool:
    return user.is_admin or "parts" in (user.permissions or [])


@contextmanager
def _series_errors():
    try:
        with service_errors():
            yield
    except SeriesSourceNotFound as exc:
        raise HTTPException(404, str(exc)) from exc
    except SeriesRootChanged as exc:
        raise HTTPException(409, str(exc)) from exc
    except SeriesRowError as exc:
        raise HTTPException(400, {"row": exc.row, "message": str(exc)}) from exc


@parts_router.get("/{source_id}/batch-series-copy", response_model=SeriesCopyPreview[PartResponse])
def preview_part_series(source_id: str, db: Session = Depends(get_db)):
    with _series_errors():
        return preview_series_copy(db, Part, source_id)


@parts_router.post("/{source_id}/batch-series-copy", response_model=SeriesCopyResult[PartResponse], status_code=201)
def copy_part_series(
    source_id: str, body: SeriesCopyRequest[PartSeriesCopyRow], db: Session = Depends(get_db, scope="function"),
):
    with _series_errors():
        return batch_series_copy(db, Part, source_id, body)


@jewelries_router.get("/{source_id}/batch-series-copy", response_model=SeriesCopyPreview[JewelryResponse])
def preview_jewelry_series(
    source_id: str, db: Session = Depends(get_db), can_edit_bom: bool = Depends(_can_edit_jewelry_bom),
):
    with _series_errors():
        return preview_series_copy(db, Jewelry, source_id, can_edit_bom=can_edit_bom)


@jewelries_router.post("/{source_id}/batch-series-copy", response_model=SeriesCopyResult[JewelryResponse], status_code=201)
def copy_jewelry_series(
    source_id: str, body: SeriesCopyRequest[JewelrySeriesCopyRow], db: Session = Depends(get_db, scope="function"),
    can_edit_bom: bool = Depends(_can_edit_jewelry_bom),
):
    if not can_edit_bom and any(row.bom for row in body.rows):
        raise HTTPException(403, "需要配件权限才能逐项选择用料或修改用量")
    with _series_errors():
        return batch_series_copy(db, Jewelry, source_id, body)
