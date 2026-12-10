from datetime import datetime
from decimal import Decimal
from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


RestockShortfallQty = Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=4)]


class RestockRequestCreate(BaseModel):
    part_id: str = Field(min_length=1)
    handcraft_order_id: Optional[str] = None
    source: Literal["picking", "manual"]
    note: Optional[str] = None
    shortfall_qty: Optional[RestockShortfallQty] = None
    reject_existing: bool = False


class RestockRequestPatch(BaseModel):
    status: Literal["done"]
    expected_revision: Optional[int] = Field(None, ge=0)


class RestockRequestRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    part_id: str
    handcraft_order_id: Optional[str]
    source: str
    status: str
    shortfall_qty: Optional[float] = None
    restocked_qty: float
    revision: int
    note: Optional[str]
    created_at: datetime
    completed_at: Optional[datetime]


class RestockShortfallUpdate(BaseModel):
    # Null means undecided; 0 means no shortage without deleting the source.
    shortfall_qty: Optional[RestockShortfallQty] = None
    expected_revision: Optional[int] = Field(None, ge=0)


class RestockRegistrationItem(BaseModel):
    request_id: int = Field(gt=0)
    qty: Decimal = Field(gt=0, max_digits=10, decimal_places=4)
    expected_revision: int = Field(ge=0)


class RestockRegistrationRequest(BaseModel):
    items: list[RestockRegistrationItem] = Field(min_length=1)


class RestockSourceItem(BaseModel):
    request_id: int
    handcraft_order_id: Optional[str]
    supplier_name: str
    created_at: datetime
    qty: Optional[float] = None
    restocked_qty: float
    revision: int
    note: Optional[str] = None


class RestockSummaryItem(BaseModel):
    part_id: str
    part_name: str
    part_image: Optional[str] = None
    current_stock: float
    source_count: int
    total_qty: Optional[float] = None
    sources: List[RestockSourceItem]


class RestockHistoryItem(BaseModel):
    id: int
    request_id: int
    is_legacy: bool
    part_id: str
    part_name: str
    handcraft_order_id: Optional[str]
    supplier_name: Optional[str]
    source: str
    qty: Optional[float] = None
    remaining_qty: Optional[float] = None
    note: Optional[str]
    created_at: datetime
    completed_at: Optional[datetime]
