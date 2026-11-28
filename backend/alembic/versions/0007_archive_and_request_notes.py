"""Archive (hide a photo without moving it) and an optional note on delete/archive requests.

Revision ID: 0007
Revises: 0006
"""
import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("items", sa.Column("archived_at", sa.DateTime(), nullable=True))
    op.add_column("items", sa.Column("archived_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True))
    op.create_index("ix_items_archived_at", "items", ["archived_at"])
    op.add_column("decisions", sa.Column("note", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("decisions", "note")
    op.drop_index("ix_items_archived_at", table_name="items")
    op.drop_column("items", "archived_by")
    op.drop_column("items", "archived_at")
