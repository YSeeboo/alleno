from sqlalchemy import CheckConstraint, Column, ForeignKey, Integer, Numeric, String, UniqueConstraint

from database import Base


class OrderSampleSource(Base):
    """An order's reference to a received sample, not a production or stock claim."""

    __tablename__ = "order_sample_source"

    id = Column(Integer, primary_key=True)
    order_id = Column(String, ForeignKey("order.id", ondelete="CASCADE"), nullable=False)
    source_type = Column(String, nullable=False)
    # Keep the original item identity and display fields even if the source is deleted.
    source_item_id = Column(Integer, nullable=False)
    production_order_id = Column(String, nullable=False)
    handcraft_item_id = Column(Integer, ForeignKey("handcraft_jewelry_item.id", ondelete="SET NULL"), index=True)
    plating_item_id = Column(Integer, ForeignKey("plating_order_item.id", ondelete="SET NULL"), index=True)
    supplier_name = Column(String, nullable=False)
    product_type = Column(String, nullable=False)
    product_id = Column(String, nullable=False)
    product_name = Column(String, nullable=False)
    unit = Column(String, nullable=True)
    received = Column(Numeric(18, 4), nullable=False)
    note = Column(String(500), nullable=True)

    __table_args__ = (
        UniqueConstraint("order_id", "source_type", "source_item_id", name="uq_order_sample_source"),
        CheckConstraint("received > 0", name="ck_order_sample_source_received"),
        CheckConstraint(
            "(source_type = 'handcraft' AND plating_item_id IS NULL AND "
            "(handcraft_item_id IS NULL OR handcraft_item_id = source_item_id)) OR "
            "(source_type = 'plating' AND handcraft_item_id IS NULL AND "
            "(plating_item_id IS NULL OR plating_item_id = source_item_id))",
            name="ck_order_sample_source_identity",
        ),
    )
