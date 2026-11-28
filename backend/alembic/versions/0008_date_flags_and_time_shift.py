"""Suspect-date flags (Google upload date, import batch, camera clock off) and manual time adjustments.

Revision ID: 0008
Revises: 0007
"""
import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("files", sa.Column("date_flag", sa.String(16), nullable=True))
    op.add_column("files", sa.Column("taken_shift", sa.Integer(), nullable=True))
    op.create_index("ix_files_date_flag", "files", ["date_flag"])


def downgrade() -> None:
    op.drop_index("ix_files_date_flag", table_name="files")
    op.drop_column("files", "taken_shift")
    op.drop_column("files", "date_flag")
