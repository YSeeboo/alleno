from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


SampleSourceType = Literal["handcraft", "plating"]


class SampleSourceNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def strip_note(cls, value):
        return (value.strip() or None) if value is not None else None


class SampleSourceCreate(SampleSourceNote):
    source_type: SampleSourceType
    source_item_id: int = Field(gt=0, le=2147483647)
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class SampleSourceIdentity(BaseModel):
    source_type: SampleSourceType
    source_item_id: int
    production_order_id: str
    supplier_name: str
    product_type: Literal["part", "jewelry"]
    product_id: str
    product_name: str
    unit: str | None
    received: Decimal


class SampleSourceOption(SampleSourceIdentity):
    revision: str


class SampleSourceResponse(SampleSourceIdentity):
    id: int
    note: str | None
    source_state: Literal["current", "reduced", "unavailable", "snapshot"]
