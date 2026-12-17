from decimal import Decimal
from typing import Annotated, Generic, TypeVar

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


RequiredText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Fee = Annotated[Decimal, Field(ge=0, max_digits=18, decimal_places=7)]
T = TypeVar("T")


class SeriesBomItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    part_id: RequiredText
    qty_per_unit: Decimal = Field(gt=0, max_digits=10, decimal_places=4)


class SeriesCopyRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: RequiredText
    category: RequiredText
    unit: str | None = None
    image: str | None = None
    wholesale_price: Fee | None = None
    bom: list[SeriesBomItem]
    unit_confirmed: bool = False


class JewelrySeriesCopyRow(SeriesCopyRow):
    # Null means to copy the full source BOM without sending material details.
    bom: list[SeriesBomItem] | None
    retail_price: Fee | None = None
    handcraft_cost: Fee | None = None


class PartSeriesCopyRow(SeriesCopyRow):
    purchase_cost: Fee | None = None
    plating_cost: Fee | None = None
    bead_cost: Fee | None = None
    assembly_cost: Fee | None = None


class SeriesCopyRequest(BaseModel, Generic[T]):
    model_config = ConfigDict(extra="forbid")

    # These are the values seen in the preview, not caller-selected destinations.
    root_id: RequiredText
    source_unit: str | None
    inherit_fees: bool = True
    rows: list[T] = Field(min_length=1)


class SeriesRoot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str


class SeriesBomPreview(BaseModel):
    part_id: str
    name: str
    unit: str | None
    qty_per_unit: float


class SeriesCopyPreview(BaseModel, Generic[T]):
    source: T
    root: SeriesRoot
    bom: list[SeriesBomPreview]
    has_bom: bool
    can_edit_bom: bool = True


class SeriesCopyResult(BaseModel, Generic[T]):
    root_id: str
    items: list[T]
