"""Add subject_area (chủ đề + điều kiện mặc định, tab Chủ đề ở trang Quy định nghiệp vụ)

Revision ID: f7a3d9c1b5e2
Revises: e5b2c8d1f4a6
Create Date: 2026-11-11

Bảng đã có (tạo tay lúc phát triển) thì bỏ qua.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f7a3d9c1b5e2"
down_revision: Union[str, None] = "e5b2c8d1f4a6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("subject_area"):
        return
    op.create_table(
        "subject_area",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("domain", sa.String(32), nullable=False, index=True),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("label", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("base_tables", postgresql.JSONB(), nullable=False),
        sa.Column("tables", postgresql.JSONB(), nullable=False),
        sa.Column("default_filters", postgresql.JSONB(), nullable=False),
        sa.Column("release_words", postgresql.JSONB(), nullable=False),
        sa.Column("exempt_metrics", postgresql.JSONB(), nullable=False),
        sa.Column("updated_by", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("domain", "name", name="uq_subject_area_domain_name"),
    )


def downgrade() -> None:
    op.drop_table("subject_area")
