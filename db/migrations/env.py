import sys
import os
import asyncio
from logging.config import fileConfig

from sqlalchemy import engine_from_config
from sqlalchemy import pool

from alembic import context

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.append(BASE_DIR)

from config import get_settings
from db.connection import Base
from api.models.business_rule import BusinessRule
from api.models.faq import FAQ
from api.models.app_user import AppUser
from api.models.data_dictionary import DatasetDictionary, ColumnDictionary, RelationshipContract
from api.models.expert_rule import ExpertRule

settings = get_settings()

config = context.config

sync_url = settings.internal_database_url.replace("+asyncpg", "+psycopg2").replace("ssl=disable", "sslmode=disable")
config.set_main_option("sqlalchemy.url", sync_url)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Bảng alembic KHÔNG quản lý: lịch sử chat (create_all trong init_internal_db) và bảng của
# LangGraph checkpointer. Thiếu bộ lọc này, autogenerate sinh lệnh DROP chúng
# (lỗi đã xảy ra ở revision fc74da33ac26).
EXCLUDED_TABLES = {
    "conversations", "messages",
    "checkpoints", "checkpoint_blobs", "checkpoint_writes", "checkpoint_migrations",
}


def include_object(obj, name, type_, reflected, compare_to):
    table = name if type_ == "table" else getattr(getattr(obj, "table", None), "name", None)
    return table not in EXCLUDED_TABLES

def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
    )
    with context.begin_transaction():
        context.run_migrations()

def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, include_object=include_object)
        with context.begin_transaction():
            context.run_migrations()

if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()