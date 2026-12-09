from sqlalchemy import CheckConstraint, Column, ForeignKey, Integer, Numeric, String, UniqueConstraint

from database import Base


class OrderDedicatedMaterial(Base):
    """Manually recorded order-only requirement, neither a BOM nor a stock claim."""

    __tablename__ = "order_dedicated_material"

    id = Column(Integer, primary_key=True)
    order_id = Column(String, ForeignKey("order.id", ondelete="CASCADE"), nullable=False)
    part_id = Column(String, ForeignKey("part.id"), nullable=False, index=True)
    quantity = Column(Numeric(14, 4), nullable=False)
    unit = Column(String, nullable=True)
    note = Column(String(500), nullable=True)

    __table_args__ = (
        UniqueConstraint("order_id", "part_id", name="uq_order_dedicated_material_part"),
        CheckConstraint("quantity > 0", name="ck_order_dedicated_material_quantity"),
    )
