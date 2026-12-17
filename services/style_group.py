def lock_style_group(db, model, source_id):
    """Lock the current subject before its members, and refresh after waiting."""
    source = db.get(model, source_id, populate_existing=True)
    if source is None:
        return None, None

    while True:
        root_id = source.style_group or source.id
        # NO KEY UPDATE still lets concurrent inserts reference these parts by FK.
        root = db.get(model, root_id, with_for_update={"key_share": True}, populate_existing=True)
        source = db.get(model, source_id, populate_existing=True)
        if source is None:
            return None, None
        if (source.style_group or source.id) == root_id:
            return source, root


def promote_style_member(db, model, root):
    if root.style_group != root.id:
        return
    members = db.query(model).filter(model.style_group == root.id, model.id != root.id).all()
    if members:
        new_root_id = min(member.id for member in members)
        for member in members:
            member.style_group = new_root_id
