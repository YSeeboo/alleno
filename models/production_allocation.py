"""Quantity plans, deliberately separate from legacy links and stock movements."""
from sqlalchemy import JSON, CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, Numeric, String, UniqueConstraint

from database import Base
from time_utils import now_beijing


class ProductionAllocation(Base):
    __tablename__ = "production_allocation"

    id = Column(Integer, primary_key=True, autoincrement=True)
    order_item_id = Column(Integer, ForeignKey("order_item.id"), nullable=False, index=True)
    plating_order_item_id = Column(Integer, ForeignKey("plating_order_item.id"), index=True)
    # Only output rows: HandcraftPartItem records issued inputs, not production.
    handcraft_jewelry_item_id = Column(Integer, ForeignKey("handcraft_jewelry_item.id"), index=True)
    quantity = Column(Numeric(14, 4), nullable=False)
    created_at = Column(DateTime, nullable=False, default=now_beijing)

    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_production_allocation_positive"),
        CheckConstraint(
            "(plating_order_item_id IS NULL) <> (handcraft_jewelry_item_id IS NULL)",
            name="ck_production_allocation_source_xor",
        ),
        UniqueConstraint("order_item_id", "plating_order_item_id", name="uq_allocation_order_plating"),
        UniqueConstraint("order_item_id", "handcraft_jewelry_item_id", name="uq_allocation_order_handcraft"),
    )


class ProductionLinkConversion(Base):
    """Audit of a manually confirmed conversion, independent of later edits/deletions."""
    __tablename__ = "production_link_conversion"

    legacy_link_id = Column(Integer, primary_key=True, autoincrement=False)
    order_id = Column(String, nullable=False)
    order_todo_item_id = Column(Integer, nullable=True)
    source_type = Column(String, nullable=False)
    production_order_id = Column(String, nullable=False)
    source_item_id = Column(Integer, nullable=False)
    confirmed_allocations = Column(JSON, nullable=False)
    converted_by = Column(String, nullable=False)
    converted_at = Column(DateTime, nullable=False, default=now_beijing)

    __table_args__ = (Index("ix_link_conversion_source", "source_type", "source_item_id"),
                      Index("ix_link_conversion_order", "order_id", "source_type"))
