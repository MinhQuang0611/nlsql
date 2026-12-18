"""Add period_table / period_column / period_kind to dataset_dictionary (hiểu "năm nay", "kỳ này")

Revision ID: a8e4c2f6d1b9
Revises: f7a3d9c1b5e2
Create Date: 2026-11-11

Cột đã có (thêm tay lúc phát triển) thì bỏ qua.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a8e4c2f6d1b9"
down_revision: Union[str, None] = "f7a3d9c1b5e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_COLS = (("period_table", sa.String(255)), ("period_column", sa.String(255)), ("period_kind", sa.String(16)))


def upgrade() -> None:
    have = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("dataset_dictionary")}
    for name, typ in _COLS:
        if name not in have:
            op.add_column("dataset_dictionary", sa.Column(name, typ, nullable=True))


def downgrade() -> None:
    for name, _ in _COLS:
        op.drop_column("dataset_dictionary", name)
