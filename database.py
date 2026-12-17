import logging

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base
from sqlalchemy.orm import sessionmaker

from config import settings

logger = logging.getLogger(__name__)

engine = create_engine(settings.DATABASE_URL)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def _ensure_indexes(conn, inspector):
    """Create missing indexes defined in model metadata."""
    import models  # noqa: F401 — ensure all models are loaded
    for table in Base.metadata.tables.values():
        if not inspector.has_table(table.name):
            continue
        existing = {idx["name"] for idx in inspector.get_indexes(table.name)}
        for idx in table.indexes:
            if idx.name not in existing:
                cols = ", ".join(c.name for c in idx.columns)
                conn.execute(text(
                    f'CREATE INDEX IF NOT EXISTS "{idx.name}" ON "{table.name}" ({cols})'
                ))
                logger.warning("Created missing index %s on %s", idx.name, table.name)


def backfill_handcraft_part_counters(conn):
    """One-time split of handcraft_part_item.received_qty into returned/consumed.

    returned_qty := Σ qty of this part_item's item_type='part' receipt rows
                    (direct surplus returns).
    consumed_qty := max(received_qty - returned_qty, 0)  (the rest = auto-consumed).

    Invoked once from ensure_schema_compat when the returned_qty/consumed_qty
    columns are first added (guarded by added_split). The UPDATEs are absolute
    (not additive), so the function is safe to re-run, but it is NOT called on
    every startup.
    """
    conn.execute(text("""
        WITH ret AS (
            SELECT hri.handcraft_part_item_id AS pid,
                   COALESCE(SUM(hri.qty), 0) AS returned
            FROM handcraft_receipt_item hri
            WHERE hri.item_type = 'part'
              AND hri.handcraft_part_item_id IS NOT NULL
            GROUP BY hri.handcraft_part_item_id
        )
        UPDATE handcraft_part_item p
        SET returned_qty = COALESCE(ret.returned, 0),
            consumed_qty = GREATEST(COALESCE(p.received_qty, 0) - COALESCE(ret.returned, 0), 0)
        FROM ret
        WHERE p.id = ret.pid
    """))
    # Part items with received_qty but no part receipts → all consumed.
    conn.execute(text("""
        UPDATE handcraft_part_item p
        SET returned_qty = 0,
            consumed_qty = COALESCE(p.received_qty, 0)
        WHERE COALESCE(p.received_qty, 0) > 0
          AND NOT EXISTS (
            SELECT 1 FROM handcraft_receipt_item hri
            WHERE hri.handcraft_part_item_id = p.id AND hri.item_type = 'part'
          )
    """))


def ensure_schema_compat(target_engine=None):
    target_engine = target_engine or engine
    with target_engine.begin() as conn:
        inspector = inspect(conn)

        # Archiving is separate from completion: never alter stock or received qty.
        for table in ("plating_order", "handcraft_order"):
            if inspector.has_table(table):
                columns = {c["name"] for c in inspector.get_columns(table)}
                for name, sql_type in (
                    ("archived_at", "TIMESTAMP NULL"),
                    ("archive_reason", "TEXT NULL"),
                    ("archived_by", "VARCHAR NULL"),
                    ("archive_batch_id", "VARCHAR NULL"),
                ):
                    if name not in columns:
                        conn.execute(text(f'ALTER TABLE "{table}" ADD COLUMN {name} {sql_type}'))
                        logger.warning("Added missing %s.%s", table, name)

        if inspector.has_table("vendor_receipt"):
            columns = {col["name"] for col in inspector.get_columns("vendor_receipt")}
            if "order_id" not in columns:
                conn.execute(text("ALTER TABLE vendor_receipt ADD COLUMN order_id VARCHAR NULL"))
                logger.warning("Added missing vendor_receipt.order_id column")

        if inspector.has_table("plating_order"):
            columns = {col["name"] for col in inspector.get_columns("plating_order")}
            if "delivery_images" not in columns:
                conn.execute(text("ALTER TABLE plating_order ADD COLUMN delivery_images TEXT NULL"))
                logger.warning("Added missing plating_order.delivery_images column")

        if inspector.has_table("handcraft_order"):
            columns = {col["name"] for col in inspector.get_columns("handcraft_order")}
            if "delivery_images" not in columns:
                conn.execute(text("ALTER TABLE handcraft_order ADD COLUMN delivery_images TEXT NULL"))
                logger.warning("Added missing handcraft_order.delivery_images column")
            if "receipt_code" not in columns:
                conn.execute(text("ALTER TABLE handcraft_order ADD COLUMN receipt_code VARCHAR NULL"))
                logger.warning("Added missing handcraft_order.receipt_code column")
            # Partial unique index is the sole uniqueness guarantee for
            # receipt_code (model has no `unique=True`). Run unconditionally
            # — IF NOT EXISTS makes it idempotent — so fresh DBs created by
            # create_all() (which doesn't reach the ALTER branch) also get
            # the constraint, not just upgraded ones.
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_handcraft_order_receipt_code "
                "ON handcraft_order (receipt_code) WHERE receipt_code IS NOT NULL"
            ))
            # Backfill receipt_code for any pre-existing rows. Idempotent — a
            # no-op once every row has a code. Needed for HCs created before
            # ca56591 wired create_handcraft_order; they still show up on
            # supplier-facing PDFs and would otherwise render 'None'.
            missing_rows = conn.execute(text(
                "SELECT id FROM handcraft_order WHERE receipt_code IS NULL"
            )).scalars().all()
            if missing_rows:
                import secrets
                from services.handcraft import _RECEIPT_CODE_ALPHABET
                used_codes = set(conn.execute(text(
                    "SELECT receipt_code FROM handcraft_order WHERE receipt_code IS NOT NULL"
                )).scalars().all())
                for hc_id in missing_rows:
                    code = None
                    for _ in range(20):
                        candidate = "".join(secrets.choice(_RECEIPT_CODE_ALPHABET) for _ in range(5))
                        if candidate not in used_codes:
                            used_codes.add(candidate)
                            code = candidate
                            break
                    if code is None:
                        raise RuntimeError(f"Failed to backfill receipt_code for {hc_id}")
                    conn.execute(
                        text("UPDATE handcraft_order SET receipt_code=:c WHERE id=:id"),
                        {"c": code, "id": hc_id},
                    )
                logger.warning("Backfilled receipt_code for %d existing row(s)", len(missing_rows))

        if inspector.has_table("handcraft_jewelry_item"):
            columns = {col["name"] for col in inspector.get_columns("handcraft_jewelry_item")}
            if "dispatched_at" not in columns:
                conn.execute(text(
                    "ALTER TABLE handcraft_jewelry_item ADD COLUMN dispatched_at TIMESTAMP NULL"
                ))
                logger.warning("Added missing handcraft_jewelry_item.dispatched_at column (no historical backfill)")
            if "customer_name" not in columns:
                conn.execute(text(
                    "ALTER TABLE handcraft_jewelry_item ADD COLUMN customer_name VARCHAR NULL"
                ))
                logger.warning("Added missing handcraft_jewelry_item.customer_name column")

        if inspector.has_table("part"):
            columns = {col["name"] for col in inspector.get_columns("part")}
            if "parent_part_id" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN parent_part_id VARCHAR NULL REFERENCES part(id)"))
                logger.warning("Added missing part.parent_part_id column")
            if "style_group" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN IF NOT EXISTS style_group VARCHAR NULL"))
                logger.warning("Added missing part.style_group column")
            if "spec" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN spec VARCHAR NULL"))
                logger.warning("Added missing part.spec column")
            for cost_col in ("purchase_cost", "bead_cost", "plating_cost", "assembly_cost"):
                if cost_col not in columns:
                    conn.execute(text(f"ALTER TABLE part ADD COLUMN {cost_col} NUMERIC(18,7) NULL"))
                    logger.warning("Added missing part.%s column", cost_col)
            if "is_composite" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN is_composite BOOLEAN NOT NULL DEFAULT false"))
                conn.execute(text(
                    "UPDATE part SET is_composite = true "
                    "WHERE id IN (SELECT DISTINCT parent_part_id FROM part_bom)"
                ))
                logger.warning("Added missing part.is_composite column (backfilled from part_bom)")
            if "size_tier" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN size_tier VARCHAR NULL"))
                # LIKE 'PJ-DZ-%' / 'PJ-LT-%' also matches variant IDs like
                # PJ-DZ-00001-G-45cm — by design, so root and its variants
                # backfill to the same tier (matching create_part_variant
                # behaviour, which inherits size_tier from the donor).
                conn.execute(text(
                    "UPDATE part SET size_tier = CASE "
                    "WHEN id LIKE 'PJ-DZ-%' THEN 'medium' "
                    "WHEN id LIKE 'PJ-LT-%' THEN 'medium' "
                    "ELSE 'small' END"
                ))
                conn.execute(text("ALTER TABLE part ALTER COLUMN size_tier SET NOT NULL"))
                logger.warning("Added missing part.size_tier column (backfilled by category prefix)")
            if "buffer_ratio_override" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN buffer_ratio_override NUMERIC(5,4) NULL"))
                logger.warning("Added missing part.buffer_ratio_override column")
            if "buffer_floor_override" not in columns:
                conn.execute(text("ALTER TABLE part ADD COLUMN buffer_floor_override INTEGER NULL"))
                logger.warning("Added missing part.buffer_floor_override column")

        if inspector.has_table("plating_order_item"):
            columns = {col["name"] for col in inspector.get_columns("plating_order_item")}
            if "receive_part_id" not in columns:
                conn.execute(text("ALTER TABLE plating_order_item ADD COLUMN receive_part_id VARCHAR NULL REFERENCES part(id)"))
                logger.warning("Added missing plating_order_item.receive_part_id column")

        # Upgrade qty columns from Numeric(10,4) to Numeric(18,4)
        _qty_columns = [
            ("inventory_log", "change_qty", "NUMERIC(18,4)"),
        ]
        for table, col, new_type in _qty_columns:
            if not inspector.has_table(table):
                continue
            for c in inspector.get_columns(table):
                if c["name"] != col:
                    continue
                ct = c["type"]
                needs_upgrade = (
                    hasattr(ct, "precision") and ct.precision is not None
                    and ct.precision < 18
                )
                if needs_upgrade:
                    conn.execute(text(f'ALTER TABLE "{table}" ALTER COLUMN {col} TYPE {new_type}'))
                    logger.warning("Upgraded %s.%s to %s", table, col, new_type)
                break

        # Upgrade price/amount columns to Numeric(18,7)
        _price_columns = [
            ("jewelry", "retail_price", "NUMERIC(18,7)"),
            ("jewelry", "wholesale_price", "NUMERIC(18,7)"),
            ("part", "unit_cost", "NUMERIC(18,7)"),
            ("order", "total_amount", "NUMERIC(18,7)"),
            ("order_item", "unit_price", "NUMERIC(18,7)"),
            ("purchase_order", "total_amount", "NUMERIC(18,7)"),
            ("purchase_order_item", "price", "NUMERIC(18,7)"),
            ("purchase_order_item", "amount", "NUMERIC(18,7)"),
            ("plating_receipt", "total_amount", "NUMERIC(18,7)"),
            ("plating_receipt_item", "price", "NUMERIC(18,7)"),
            ("plating_receipt_item", "amount", "NUMERIC(18,7)"),
        ]
        for table, col, new_type in _price_columns:
            if not inspector.has_table(table):
                continue
            for c in inspector.get_columns(table):
                if c["name"] != col:
                    continue
                ct = c["type"]
                needs_upgrade = (
                    hasattr(ct, "scale") and hasattr(ct, "precision")
                    and (ct.scale < 7 or ct.precision < 18)
                )
                if needs_upgrade:
                    conn.execute(text(f'ALTER TABLE "{table}" ALTER COLUMN {col} TYPE {new_type}'))
                    logger.warning("Upgraded %s.%s to %s", table, col, new_type)
                break

        # HandcraftPartItem: add received_qty and status columns + data migration
        if inspector.has_table("handcraft_part_item"):
            columns = {col["name"] for col in inspector.get_columns("handcraft_part_item")}
            if "received_qty" not in columns:
                conn.execute(text("ALTER TABLE handcraft_part_item ADD COLUMN received_qty NUMERIC(10,4) DEFAULT 0"))
                logger.warning("Added missing handcraft_part_item.received_qty column")
            if "status" not in columns:
                conn.execute(text("ALTER TABLE handcraft_part_item ADD COLUMN status VARCHAR NOT NULL DEFAULT '未送出'"))
                logger.warning("Added missing handcraft_part_item.status column")
                # Data migration: fix status for existing rows
                conn.execute(text(
                    "UPDATE handcraft_part_item SET status = '制作中' "
                    "WHERE handcraft_order_id IN (SELECT id FROM handcraft_order WHERE status = 'processing')"
                ))
                conn.execute(text(
                    "UPDATE handcraft_part_item SET status = '已收回' "
                    "WHERE handcraft_order_id IN (SELECT id FROM handcraft_order WHERE status = 'completed')"
                ))
            cols2 = {col["name"] for col in inspector.get_columns("handcraft_part_item")}
            added_split = False
            if "returned_qty" not in cols2:
                conn.execute(text("ALTER TABLE handcraft_part_item ADD COLUMN returned_qty NUMERIC(10,4) DEFAULT 0"))
                logger.warning("Added missing handcraft_part_item.returned_qty column")
                added_split = True
            if "consumed_qty" not in cols2:
                conn.execute(text("ALTER TABLE handcraft_part_item ADD COLUMN consumed_qty NUMERIC(10,4) DEFAULT 0"))
                logger.warning("Added missing handcraft_part_item.consumed_qty column")
                added_split = True
            if added_split:
                backfill_handcraft_part_counters(conn)
                logger.warning("Backfilled handcraft_part_item returned_qty/consumed_qty")

        # Migrate historical supplier/vendor names into supplier table
        if inspector.has_table("supplier"):
            _supplier_migrations = [
                ("plating_order", "supplier_name", "plating"),
                ("handcraft_order", "supplier_name", "handcraft"),
                ("purchase_order", "vendor_name", "parts"),
                ("plating_receipt", "vendor_name", "plating"),
                ("handcraft_receipt", "supplier_name", "handcraft"),
            ]
            for table, col, stype in _supplier_migrations:
                if inspector.has_table(table):
                    conn.execute(text(
                        f'INSERT INTO supplier (name, type, created_at) '
                        f'SELECT DISTINCT TRIM({col}), :stype, now() FROM "{table}" '
                        f'WHERE {col} IS NOT NULL AND TRIM({col}) != \'\' '
                        f'ON CONFLICT (name, type) DO NOTHING'
                    ), {"stype": stype})
            # Backfill NULL created_at for rows from earlier migration runs
            conn.execute(text(
                "UPDATE supplier SET created_at = now() WHERE created_at IS NULL"
            ))

        if inspector.has_table("jewelry"):
            columns = {col["name"] for col in inspector.get_columns("jewelry")}
            if "handcraft_cost" not in columns:
                conn.execute(text("ALTER TABLE jewelry ADD COLUMN handcraft_cost NUMERIC(18,7) NULL"))
                logger.warning("Added missing jewelry.handcraft_cost column")
            if "structure_image" not in columns:
                conn.execute(text("ALTER TABLE jewelry ADD COLUMN structure_image VARCHAR NULL"))
                logger.warning("Added missing jewelry.structure_image column")

        if inspector.has_table("order"):
            columns = {col["name"] for col in inspector.get_columns("order")}
            if "packaging_cost" not in columns:
                conn.execute(text('ALTER TABLE "order" ADD COLUMN packaging_cost NUMERIC(18,7) NULL'))
                logger.warning("Added missing order.packaging_cost column")

        # --- order extra info fields ---
        if inspector.has_table("order"):
            cols = [c["name"] for c in inspector.get_columns("order")]
            for col_name, col_type in [
                ("barcode_text", "TEXT"),
                ("barcode_image", "VARCHAR"),
                ("mark_text", "TEXT"),
                ("mark_image", "VARCHAR"),
                ("note", "TEXT"),
                ("has_barcode", "BOOLEAN NOT NULL DEFAULT false"),
            ]:
                if col_name not in cols:
                    conn.execute(text(
                        f'ALTER TABLE "order" ADD COLUMN {col_name} {col_type}'
                    ))
                    logger.warning("Added missing order.%s column", col_name)

        # --- order_item.customer_code ---
        if inspector.has_table("order_item"):
            cols = [c["name"] for c in inspector.get_columns("order_item")]
            if "customer_code" not in cols:
                conn.execute(text(
                    "ALTER TABLE order_item ADD COLUMN customer_code VARCHAR"
                ))
                logger.warning("Added missing order_item.customer_code column")

        # --- part.wholesale_price ---
        if inspector.has_table("part"):
            cols = {c["name"] for c in inspector.get_columns("part")}
            if "wholesale_price" not in cols:
                conn.execute(text(
                    "ALTER TABLE part ADD COLUMN wholesale_price NUMERIC(18,7) NULL"
                ))
                logger.warning("Added missing part.wholesale_price column")

        # --- order_item: part_id + nullable jewelry_id + XOR CHECK ---
        if inspector.has_table("order_item"):
            cols = {c["name"]: c for c in inspector.get_columns("order_item")}
            if "part_id" not in cols:
                conn.execute(text(
                    "ALTER TABLE order_item ADD COLUMN part_id VARCHAR NULL "
                    "REFERENCES part(id)"
                ))
                logger.warning("Added missing order_item.part_id column")
            if cols.get("jewelry_id") and cols["jewelry_id"]["nullable"] is False:
                conn.execute(text(
                    "ALTER TABLE order_item ALTER COLUMN jewelry_id DROP NOT NULL"
                ))
                logger.warning("Made order_item.jewelry_id nullable")
            existing_constraints = {
                c["name"] for c in inspector.get_check_constraints("order_item")
            }
            if "ck_order_item_jewelry_xor_part" not in existing_constraints:
                conn.execute(text(
                    "ALTER TABLE order_item ADD CONSTRAINT "
                    "ck_order_item_jewelry_xor_part "
                    "CHECK ((jewelry_id IS NULL) <> (part_id IS NULL))"
                ))
                logger.warning("Added missing order_item XOR CHECK constraint")

        # --- order_cost_snapshot_item: part_id columns + nullability ---
        if inspector.has_table("order_cost_snapshot_item"):
            cols = {c["name"]: c for c in inspector.get_columns("order_cost_snapshot_item")}
            if "part_id" not in cols:
                conn.execute(text(
                    "ALTER TABLE order_cost_snapshot_item ADD COLUMN part_id VARCHAR NULL"
                ))
                logger.warning("Added missing order_cost_snapshot_item.part_id column")
            if "part_name" not in cols:
                conn.execute(text(
                    "ALTER TABLE order_cost_snapshot_item ADD COLUMN part_name VARCHAR NULL"
                ))
                logger.warning("Added missing order_cost_snapshot_item.part_name column")
            for col_name in ("jewelry_id", "jewelry_unit_cost", "jewelry_total_cost"):
                if cols.get(col_name) and cols[col_name]["nullable"] is False:
                    conn.execute(text(
                        f"ALTER TABLE order_cost_snapshot_item "
                        f"ALTER COLUMN {col_name} DROP NOT NULL"
                    ))
                    logger.warning("Made order_cost_snapshot_item.%s nullable", col_name)

        if inspector.has_table("order_item_link"):
            columns = {col["name"] for col in inspector.get_columns("order_item_link")}
            if "purchase_order_item_id" not in columns:
                conn.execute(text(
                    "ALTER TABLE order_item_link ADD COLUMN purchase_order_item_id INTEGER NULL "
                    "REFERENCES purchase_order_item(id) UNIQUE"
                ))
                logger.warning("Added missing order_item_link.purchase_order_item_id column")

        # --- order_todo_item.batch_id ---
        if inspector.has_table("order_todo_item"):
            columns = {col["name"] for col in inspector.get_columns("order_todo_item")}
            if "batch_id" not in columns:
                conn.execute(text(
                    "ALTER TABLE order_todo_item ADD COLUMN batch_id INTEGER"
                ))
                logger.warning("Added missing order_todo_item.batch_id column")

        # --- order_todo_batch_jewelry.handcraft_jewelry_item_id ---
        if inspector.has_table("order_todo_batch_jewelry"):
            columns = {col["name"] for col in inspector.get_columns("order_todo_batch_jewelry")}
            if "handcraft_jewelry_item_id" not in columns:
                conn.execute(text(
                    "ALTER TABLE order_todo_batch_jewelry ADD COLUMN handcraft_jewelry_item_id INTEGER"
                ))
                logger.warning("Added missing order_todo_batch_jewelry.handcraft_jewelry_item_id column")
                # Backfill for existing linked batches: pair by jewelry_id + row order
                # Uses row_number() to handle duplicate jewelry_ids within the same batch
                result = conn.execute(text(
                    """
                    UPDATE order_todo_batch_jewelry bj
                    SET handcraft_jewelry_item_id = matched.hji_id
                    FROM (
                        SELECT bj_ranked.bj_id, hji_ranked.hji_id
                        FROM (
                            SELECT bj.id AS bj_id, bj.jewelry_id, b.handcraft_order_id,
                                   ROW_NUMBER() OVER (PARTITION BY bj.batch_id, bj.jewelry_id ORDER BY bj.id) AS rn
                            FROM order_todo_batch_jewelry bj
                            JOIN order_todo_batch b ON b.id = bj.batch_id
                            WHERE b.handcraft_order_id IS NOT NULL
                              AND bj.handcraft_jewelry_item_id IS NULL
                        ) bj_ranked
                        JOIN (
                            SELECT hji.id AS hji_id, hji.jewelry_id, hji.handcraft_order_id,
                                   ROW_NUMBER() OVER (PARTITION BY hji.handcraft_order_id, hji.jewelry_id ORDER BY hji.id) AS rn
                            FROM handcraft_jewelry_item hji
                        ) hji_ranked
                        ON bj_ranked.handcraft_order_id = hji_ranked.handcraft_order_id
                           AND bj_ranked.jewelry_id = hji_ranked.jewelry_id
                           AND bj_ranked.rn = hji_ranked.rn
                    ) matched
                    WHERE bj.id = matched.bj_id
                    """
                ))
                if result.rowcount:
                    logger.warning("Backfilled %d order_todo_batch_jewelry.handcraft_jewelry_item_id rows", result.rowcount)

        # --- handcraft_jewelry_item.part_id ---
        if inspector.has_table("handcraft_jewelry_item"):
            cols = [c["name"] for c in inspector.get_columns("handcraft_jewelry_item")]
            if "part_id" not in cols:
                conn.execute(text(
                    "ALTER TABLE handcraft_jewelry_item ADD COLUMN part_id VARCHAR REFERENCES part(id)"
                ))
                logger.warning("Added missing handcraft_jewelry_item.part_id column")
            # Make jewelry_id nullable (for part output items)
            conn.execute(text(
                "ALTER TABLE handcraft_jewelry_item ALTER COLUMN jewelry_id DROP NOT NULL"
            ))

        if inspector.has_table("jewelry"):
            columns = {col["name"] for col in inspector.get_columns("jewelry")}
            if "style_group" not in columns:
                conn.execute(text("ALTER TABLE jewelry ADD COLUMN style_group VARCHAR NULL"))
                logger.warning("Added missing jewelry.style_group column")

        # --- weight fields ---
        for table_name in [
            "plating_order_item",
            "handcraft_part_item",
            "handcraft_jewelry_item",
            "plating_receipt_item",
            "handcraft_receipt_item",
        ]:
            if inspector.has_table(table_name):
                cols = [c["name"] for c in inspector.get_columns(table_name)]
                if "weight" not in cols:
                    conn.execute(text(
                        f"ALTER TABLE {table_name} ADD COLUMN weight NUMERIC(10,4)"
                    ))
                    logger.warning("Added missing %s.weight column", table_name)
                if "weight_unit" not in cols:
                    conn.execute(text(
                        f"ALTER TABLE {table_name} ADD COLUMN weight_unit VARCHAR DEFAULT 'g'"
                    ))
                    logger.warning("Added missing %s.weight_unit column", table_name)

        # Trim whitespace from supplier/vendor name columns
        _name_columns = [
            ("plating_order", "supplier_name"),
            ("handcraft_order", "supplier_name"),
            ("plating_receipt", "vendor_name"),
            ("purchase_order", "vendor_name"),
            ("handcraft_receipt", "supplier_name"),
        ]
        for table, col in _name_columns:
            if inspector.has_table(table):
                result = conn.execute(text(
                    f'UPDATE "{table}" SET {col} = TRIM({col}) '
                    f'WHERE {col} != TRIM({col})'
                ))
                if result.rowcount:
                    logger.warning("Trimmed %d rows in %s.%s", result.rowcount, table, col)

        if not inspector.has_table("handcraft_picking_weight"):
            Base.metadata.tables["handcraft_picking_weight"].create(bind=conn)
            logger.warning("Created missing handcraft_picking_weight table")

        if inspector.has_table("restock_request"):
            cols = {c["name"] for c in inspector.get_columns("restock_request")}
            if "shortfall_qty" not in cols:
                conn.execute(text(
                    "ALTER TABLE restock_request ADD COLUMN shortfall_qty NUMERIC(10,4) NULL"
                ))
                logger.warning("Added missing restock_request.shortfall_qty column")
            if "restocked_qty" not in cols:
                conn.execute(text(
                    "ALTER TABLE restock_request ADD COLUMN restocked_qty NUMERIC(18,4) NOT NULL DEFAULT 0"
                ))
                logger.warning("Added missing restock_request.restocked_qty column")
            if "revision" not in cols:
                conn.execute(text(
                    "ALTER TABLE restock_request ADD COLUMN revision INTEGER NOT NULL DEFAULT 0"
                ))
                logger.warning("Added missing restock_request.revision column")

        if inspector.has_table("handcraft_picking_weight"):
            cols = {c["name"]: c for c in inspector.get_columns("handcraft_picking_weight")}
            if "actual_qty" not in cols:
                conn.execute(text(
                    "ALTER TABLE handcraft_picking_weight ADD COLUMN actual_qty NUMERIC(10,4) NULL"
                ))
                logger.warning("Added missing handcraft_picking_weight.actual_qty column")
            if cols.get("weight", {}).get("nullable") is False:
                conn.execute(text(
                    "ALTER TABLE handcraft_picking_weight ALTER COLUMN weight DROP NOT NULL"
                ))
                logger.warning("Relaxed handcraft_picking_weight.weight to NULLABLE")
            if cols.get("weight_unit", {}).get("nullable") is False:
                conn.execute(text(
                    "ALTER TABLE handcraft_picking_weight ALTER COLUMN weight_unit DROP NOT NULL"
                ))
                logger.warning("Relaxed handcraft_picking_weight.weight_unit to NULLABLE")

        # Backfill existing HandcraftPartItem.weight into handcraft_picking_weight (idempotent).
        # Each part_item with a non-null weight gets one row keyed by (part_item.id, part_item.part_id).
        # Composite part_items: the migrated row treats the weight as the parent's atomic-self weight,
        # preserving display continuity. Users can split per-atom going forward.
        conn.execute(text("""
            INSERT INTO handcraft_picking_weight
                (handcraft_order_id, part_item_id, atom_part_id, weight, weight_unit, recorded_at)
            SELECT
                hpi.handcraft_order_id, hpi.id, hpi.part_id,
                hpi.weight, COALESCE(hpi.weight_unit, 'g'),
                CURRENT_TIMESTAMP
            FROM handcraft_part_item hpi
            WHERE hpi.weight IS NOT NULL
            ON CONFLICT (part_item_id, atom_part_id) DO NOTHING
        """))

        _ensure_indexes(conn, inspector)


def get_db():
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
