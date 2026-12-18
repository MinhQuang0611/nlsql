"""Add expert_rule (quy tắc có điều kiện ở trang Quy định nghiệp vụ)

Revision ID: e5b2c8d1f4a6
Revises: d4a1f7c2e9b3
Create Date: 2026-11-08

Ở APP_ENV=development, init_internal_db() đã create_all bảng này khi app khởi động, nên upgrade bỏ
qua khi bảng đã có.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e5b2c8d1f4a6"
down_revision: Union[str, None] = "d4a1f7c2e9b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("expert_rule"):
        return
    op.create_table(
        "expert_rule",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("domain", sa.String(32), nullable=False, index=True),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("label", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("conditions", postgresql.JSONB(), nullable=False),
        sa.Column("combine", sa.String(3), nullable=False),
        sa.Column("outcome_true", sa.Text(), nullable=False),
        sa.Column("outcome_false", sa.Text(), nullable=True),
        sa.Column("exceptions", sa.Text(), nullable=True),
        sa.Column("synonyms", postgresql.JSONB(), nullable=False),
        sa.Column("examples", postgresql.JSONB(), nullable=False),
        sa.Column("updated_by", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("domain", "name", name="uq_expert_rule_domain_name"),
        sa.CheckConstraint("combine IN ('AND', 'OR')", name="ck_expert_rule_combine"),
    )


def downgrade() -> None:
    op.drop_table("expert_rule")
