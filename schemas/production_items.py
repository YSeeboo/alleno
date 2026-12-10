from typing import Annotated

from pydantic import BaseModel, Field


class DeleteProductionItemsRequest(BaseModel):
    item_ids: list[Annotated[int, Field(gt=0, strict=True)]] = Field(min_length=1)
