"""Files in a work, beside those of a chat, and the model picked for a session (ADR 0079).

Revision ID: 0076
Revises: 0075
"""

import sqlalchemy as sa

from alembic import op

revision = "0076"
down_revision = "0075"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("sessions", sa.Column("model", sa.String(64), nullable=True))
    op.alter_column("chat_files", "conversation_id", nullable=True)
    op.add_column(
        "chat_files",
        sa.Column("work_id", sa.Uuid(), sa.ForeignKey("works.id", ondelete="CASCADE")),
    )
    op.add_column(
        "chat_files",
        sa.Column(
            "work_message_id",
            sa.Uuid(),
            sa.ForeignKey("work_messages.id", ondelete="SET NULL"),
        ),
    )
    op.create_check_constraint(
        "home", "chat_files", "num_nonnulls(conversation_id, work_id) = 1"
    )
    op.create_index(
        "ix_chat_files_work_id_created_at", "chat_files", ["work_id", "created_at"]
    )
    op.create_index("ix_chat_files_work_message_id", "chat_files", ["work_message_id"])


def downgrade() -> None:
    # a work's files have no place in the old table (their objects go with the account)
    op.execute("SELECT set_config('app.bypass', 'on', true)")  # row-level security
    op.execute("DELETE FROM chat_files WHERE work_id IS NOT NULL")
    op.execute("SELECT set_config('app.bypass', '', true)")
    op.drop_index("ix_chat_files_work_message_id", "chat_files")
    op.drop_index("ix_chat_files_work_id_created_at", "chat_files")
    op.drop_constraint("home", "chat_files", type_="check")
    op.drop_column("chat_files", "work_message_id")
    op.drop_column("chat_files", "work_id")
    op.alter_column("chat_files", "conversation_id", nullable=False)
    op.drop_column("sessions", "model")
