"""Add dataset_dictionary, column_dictionary, relationship_contract (trang Semantic Layer của wren-ui)

Revision ID: d4a1f7c2e9b3
Revises: a3c9e5f1d2b7
Create Date: 2026-10-30

Ở APP_ENV=development, init_internal_db() đã create_all các bảng này khi app khởi động, nên
upgrade bỏ qua bảng đã có.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d4a1f7c2e9b3"
down_revision: Union[str, None] = "a3c9e5f1d2b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _jsonb_list(name: str) -> sa.Column:
    return sa.Column(name, postgresql.JSONB(), nullable=False, server_default="[]")


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("dataset_dictionary"):
        op.create_table(
            "dataset_dictionary",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("domain", sa.String(32), nullable=False),
            sa.Column("dataset_name", sa.String(255), nullable=False),
            sa.Column("display_name", sa.String(255), nullable=True),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("grain", sa.Text(), nullable=True),
            _jsonb_list("synonyms"),
            sa.Column("business_group", sa.String(255), nullable=True),
            sa.Column("layer", sa.String(32), nullable=True),
            sa.Column("dataset_type", sa.String(32), nullable=False, server_default="base"),
            sa.Column("create_column", sa.String(255), nullable=True),
            sa.Column("time_column", sa.String(255), nullable=True),
            sa.Column("row_kind_column", sa.String(255), nullable=True),
            _jsonb_list("grains"),
            _jsonb_list("filters"),
            _jsonb_list("metrics"),
            sa.Column("updated_by", sa.String(255), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("domain", "dataset_name", name="uq_dataset_dictionary_domain_name"),
            sa.CheckConstraint("dataset_type IN ('base', 'aggregate')", name="ck_dataset_dictionary_type"),
        )
        op.create_index("ix_dataset_dictionary_domain", "dataset_dictionary", ["domain"])
    if not inspector.has_table("column_dictionary"):
        op.create_table(
            "column_dictionary",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("dataset_id", sa.Integer(),
                      sa.ForeignKey("dataset_dictionary.id", ondelete="CASCADE"), nullable=False),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("column_name", sa.String(255), nullable=False),
            sa.Column("display_name", sa.String(255), nullable=True),
            sa.Column("data_type", sa.String(128), nullable=True),
            sa.Column("nullable", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("default_value", sa.Text(), nullable=True),
            sa.Column("is_pk", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_fk", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_unique", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("referenced_table", sa.String(255), nullable=True),
            sa.Column("referenced_column", sa.String(255), nullable=True),
            sa.Column("unit", sa.String(128), nullable=True),
            sa.Column("format", sa.String(128), nullable=True),
            sa.Column("business_term", sa.Text(), nullable=True),
            sa.Column("temporal_kind", sa.String(16), nullable=True),
            sa.Column("semantic_role", sa.String(16), nullable=True),
            _jsonb_list("aggregations"),
            _jsonb_list("synonyms"),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("is_pii", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_enum", sa.Boolean(), nullable=False, server_default=sa.false()),
            _jsonb_list("sample_values"),
            sa.Column("value_aliases", postgresql.JSONB(), nullable=False, server_default="{}"),
            sa.UniqueConstraint("dataset_id", "column_name", name="uq_column_dictionary_dataset_column"),
        )
        op.create_index("ix_column_dictionary_dataset_id", "column_dictionary", ["dataset_id"])
    if not inspector.has_table("relationship_contract"):
        op.create_table(
            "relationship_contract",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("domain", sa.String(32), nullable=False),
            sa.Column("from_table", sa.String(255), nullable=False),
            sa.Column("from_column", sa.String(255), nullable=False),
            sa.Column("to_table", sa.String(255), nullable=False),
            sa.Column("to_column", sa.String(255), nullable=False),
            sa.Column("cardinality", sa.String(16), nullable=True),
            sa.Column("status", sa.String(16), nullable=False, server_default="candidate"),
            sa.Column("source", sa.String(16), nullable=False, server_default="database"),
            sa.Column("verification", postgresql.JSONB(), nullable=True),
            sa.Column("verified_at", sa.DateTime(), nullable=True),
            sa.Column("approver", sa.String(255), nullable=True),
            sa.Column("approved_at", sa.DateTime(), nullable=True),
            sa.Column("revoker", sa.String(255), nullable=True),
            sa.Column("revoked_at", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("domain", "from_table", "from_column", "to_table", "to_column",
                                name="uq_relationship_contract_key"),
            sa.CheckConstraint("status IN ('candidate', 'approved', 'revoked')",
                               name="ck_relationship_contract_status"),
            sa.CheckConstraint("source IN ('database', 'dictionary', 'naming')",
                               name="ck_relationship_contract_source"),
        )
        op.create_index("ix_relationship_contract_domain", "relationship_contract", ["domain"])
        op.create_index("ix_relationship_contract_from_table", "relationship_contract", ["from_table"])
        op.create_index("ix_relationship_contract_to_table", "relationship_contract", ["to_table"])


def downgrade() -> None:
    op.drop_index("ix_relationship_contract_to_table", table_name="relationship_contract")
    op.drop_index("ix_relationship_contract_from_table", table_name="relationship_contract")
    op.drop_index("ix_relationship_contract_domain", table_name="relationship_contract")
    op.drop_table("relationship_contract")
    op.drop_index("ix_column_dictionary_dataset_id", table_name="column_dictionary")
    op.drop_table("column_dictionary")
    op.drop_index("ix_dataset_dictionary_domain", table_name="dataset_dictionary")
    op.drop_table("dataset_dictionary")
