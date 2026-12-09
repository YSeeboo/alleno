from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from api._errors import service_errors
from api.deps import get_current_user
from database import get_db
from models.order import Order
from models.user import User
from schemas.order_sample_source import (
    SampleSourceCreate, SampleSourceNote, SampleSourceOption, SampleSourceResponse, SampleSourceType,
)
from services.order_sample_source import (
    create_sample_source, list_sample_sources, remove_sample_source, search_sample_sources, update_sample_note,
)


# Mounted under the orders router so every operation requires orders permission.
router = APIRouter()


def _allowed_types(user):
    kinds = {"handcraft", "plating"}
    return kinds if user.is_admin else kinds.intersection(user.permissions or ())


def _require_source(user, source_type):
    if source_type not in _allowed_types(user):
        raise HTTPException(status_code=403, detail="无权查询该加工来源")


def _require_order(db, order_id):
    if db.get(Order, order_id) is None:
        raise HTTPException(status_code=404, detail="订单不存在")


@router.get("/{order_id}/sample-source-options", response_model=list[SampleSourceOption])
def api_sample_source_options(order_id: str, source_type: SampleSourceType, q: str = Query(max_length=100),
                              db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_source(user, source_type)
    _require_order(db, order_id)
    return search_sample_sources(db, source_type, q)


@router.get("/{order_id}/sample-sources", response_model=list[SampleSourceResponse])
def api_list_sample_sources(order_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_order(db, order_id)
    return list_sample_sources(db, order_id, _allowed_types(user))


@router.post("/{order_id}/sample-sources", response_model=SampleSourceResponse, status_code=201)
def api_create_sample_source(order_id: str, body: SampleSourceCreate, db: Session = Depends(get_db),
                             user: User = Depends(get_current_user)):
    _require_source(user, body.source_type)
    with service_errors():
        return create_sample_source(db, order_id, **body.model_dump())


@router.patch("/{order_id}/sample-sources/{record_id}", response_model=SampleSourceResponse)
def api_update_sample_note(order_id: str, record_id: int, body: SampleSourceNote, db: Session = Depends(get_db),
                           user: User = Depends(get_current_user)):
    with service_errors():
        row = update_sample_note(db, order_id, record_id, body.note, _allowed_types(user))
        if row is None:
            raise HTTPException(status_code=404, detail="本单打样来源不存在，请刷新核对")
        return row


@router.delete("/{order_id}/sample-sources/{record_id}", status_code=204)
def api_remove_sample_source(order_id: str, record_id: int, db: Session = Depends(get_db)):
    with service_errors():
        if not remove_sample_source(db, order_id, record_id):
            raise HTTPException(status_code=404, detail="本单打样来源不存在，请刷新核对")
