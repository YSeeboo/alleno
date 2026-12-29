from decimal import Decimal
from typing import Literal

from pydantic import BaseModel


class HandcraftProgressSource(BaseModel):
    handcraft_order_id: str
    handcraft_jewelry_item_id: int
    supplier_name: str
    unit: str
    allocated_qty: Decimal
    planned_qty: int
    received_qty: Decimal
    loss_qty: Decimal
    pending_qty: Decimal
    dispatched: bool
    attribution: Literal["verified", "shared", "legacy", "unit", "output", "quantity"]


class HandcraftProgressLine(BaseModel):
    unit: str
    allocated_qty: Decimal
    verified_allocated_qty: Decimal
    verified_received_qty: Decimal
    verified_loss_qty: Decimal
    verified_pending_qty: Decimal
    waiting_suppliers: list[str]
    sources: list[HandcraftProgressSource]


class OrderHandcraftProgress(BaseModel):
    lines: dict[int, HandcraftProgressLine]
    has_unassigned_legacy: bool
