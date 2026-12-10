from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint

from database import Base
from time_utils import now_beijing


class RestockRequest(Base):
    """A pending or completed restock request, scoped to a (part, handcraft_order)
    pair. Pure 'todo list' — does not affect inventory or order status.
    Status flows pending -> done (one-way). One row per pair, ever."""

    __tablename__ = "restock_request"

    id = Column(Integer, primary_key=True, autoincrement=True)
    part_id = Column(String, ForeignKey("part.id"), nullable=False, index=True)
    handcraft_order_id = Column(
        String, ForeignKey("handcraft_order.id"), nullable=True, index=True
    )
    source = Column(String, nullable=False)  # "picking" | "manual"
    status = Column(String, nullable=False, default="pending")  # "pending" | "done"
    # Remaining shortage (差额). Null means it has not been determined yet.
    shortfall_qty = Column(Numeric(10, 4), nullable=True)
    restocked_qty = Column(Numeric(18, 4), nullable=False, server_default="0")
    revision = Column(Integer, nullable=False, server_default="0")
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=now_beijing, nullable=False)
    completed_at = Column(DateTime, nullable=True)

    # Note: PostgreSQL treats NULLs as distinct in unique constraints, so two
    # rows with handcraft_order_id=NULL for the same part can coexist. The
    # current API blocks NULL at create time, so this is fine. If a future
    # "global manual" entry path opens up null-hc records, switch to
    # UNIQUE NULLS NOT DISTINCT (PG 15+) or add a separate guard.
    __table_args__ = (
        UniqueConstraint("part_id", "handcraft_order_id", name="uq_restock_part_order"),
    )


class RestockRegistration(Base):
    __tablename__ = "restock_registration"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # Keep a snapshot so registered batches remain readable after a pending
    # request is canceled or its associated order or part is changed/deleted.
    request_id = Column(Integer, nullable=False)
    part_id = Column(String, nullable=False, index=True)
    part_name = Column(String, nullable=False)
    handcraft_order_id = Column(String, nullable=True, index=True)
    supplier_name = Column(String, nullable=True)
    source = Column(String, nullable=False)
    note = Column(Text, nullable=True)
    qty = Column(Numeric(10, 4), nullable=False)
    remaining_qty = Column(Numeric(10, 4), nullable=False)
    created_at = Column(DateTime, nullable=False)  # when the request was marked
    registered_at = Column(DateTime, nullable=False, index=True)
