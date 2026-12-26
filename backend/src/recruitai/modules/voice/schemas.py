from pydantic import BaseModel, Field

MAX_SPOKEN = 1000


class TranscriptOut(BaseModel):
    text: str = Field(description="What was said; empty when nothing was heard.")


class SpeechIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_SPOKEN)
