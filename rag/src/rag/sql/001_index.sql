CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
    org_id uuid NOT NULL,
    id uuid NOT NULL,
    version text NOT NULL,          -- the caller's (a file hash): same version = nothing to read again
    chunker smallint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, id)
);

-- About 500 words of a paper. Found by its words at once, by meaning once `embedding` is filled.
CREATE TABLE chunks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL,
    document_id uuid NOT NULL,
    n integer NOT NULL,
    page integer NOT NULL,          -- where it starts, 1-based
    text text NOT NULL,
    words tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED,
    embedding vector,               -- no fixed length: it depends on the model
    embed_model text,
    graph smallint NOT NULL DEFAULT 0 CHECK (graph IN (0, 1, 2)),  -- to read, read, unreadable
    FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id) ON DELETE CASCADE,
    UNIQUE (org_id, document_id, n)
);
CREATE INDEX ix_chunks_words ON chunks USING gin (words);

CREATE TABLE entities (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL,
    norm text NOT NULL,             -- the name as compared: case, width and punctuation folded
    name text NOT NULL,
    kind text NOT NULL,
    UNIQUE (org_id, norm)
);

-- What was said belongs to the passage that said it: deleting a paper deletes exactly that.
CREATE TABLE mentions (
    org_id uuid NOT NULL,
    chunk_id bigint NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
    entity_id bigint NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    PRIMARY KEY (chunk_id, entity_id)
);
CREATE INDEX ix_mentions_entity ON mentions (entity_id);

CREATE TABLE relations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL,
    chunk_id bigint NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
    source bigint NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    target bigint NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    label text NOT NULL,
    UNIQUE (chunk_id, source, target, label)
);
CREATE INDEX ix_relations_source ON relations (source);
CREATE INDEX ix_relations_target ON relations (target);

-- Row-level security: a query that forgets its org sees nothing.
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['documents', 'chunks', 'entities', 'mentions', 'relations'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format(
            'CREATE POLICY org ON %I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)', t);
    END LOOP;
END $$;
