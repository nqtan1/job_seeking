"""Imports every module's models so ``Base.metadata`` is complete (Alembic autogenerate,
``alembic check`` and tests). Add a line here whenever a module gets models."""

from recruitai.ai import overrides as _overrides
from recruitai.ai import usage as _usage
from recruitai.core import run_events as _run_events
from recruitai.core import tasks as _tasks
from recruitai.core import throttle as _throttle
from recruitai.modules.agents import models as _agents
from recruitai.modules.applications import models as _applications
from recruitai.modules.calendar import models as _calendar
from recruitai.modules.candidates import models as _candidates
from recruitai.modules.coach import models as _coach
from recruitai.modules.cvreview import models as _cvreview
from recruitai.modules.diary import models as _diary
from recruitai.modules.documents import models as _documents
from recruitai.modules.identity import models as _identity
from recruitai.modules.jobs import models as _jobs
from recruitai.modules.letters import models as _letters
from recruitai.modules.matching import models as _matching
from recruitai.modules.notes import models as _notes
from recruitai.modules.radar import models as _radar
from recruitai.modules.todos import models as _todos
from recruitai.modules.work import models as _work

__all__ = [
    "_agents",
    "_applications",
    "_calendar",
    "_candidates",
    "_coach",
    "_cvreview",
    "_diary",
    "_documents",
    "_identity",
    "_jobs",
    "_letters",
    "_matching",
    "_notes",
    "_overrides",
    "_radar",
    "_run_events",
    "_tasks",
    "_throttle",
    "_todos",
    "_usage",
    "_work",
]
