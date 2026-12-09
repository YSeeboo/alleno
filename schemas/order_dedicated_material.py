from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class DedicatedMaterialUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quantity: Decimal = Field(gt=0, max_digits=14, decimal_places=4, allow_inf_nan=False)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value):
        return (value.strip() or None) if value is not None else None


class DedicatedMaterialCreate(DedicatedMaterialUpdate):
    part_id: str = Field(min_length=1, max_length=100)


class DedicatedMaterialPart(BaseModel):
    part_id: str
    part_name: str
    unit: str | None


class DedicatedMaterialResponse(DedicatedMaterialPart):
    id: int
    quantity: Decimal
    note: str | None
