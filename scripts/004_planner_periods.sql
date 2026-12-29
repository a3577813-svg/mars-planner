-- Additive migration. Run ONLY while the old application and PDF workers are stopped.
-- Does not activate the second semester. Existing rows remain in place.
BEGIN;
SET LOCAL lock_timeout = '15s';

CREATE TABLE planner_periods (
  id text PRIMARY KEY,
  start_year integer NOT NULL CHECK (start_year BETWEEN 2000 AND 2200),
  semester integer NOT NULL CHECK (semester IN (1,2)),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE(start_year,semester),
  CHECK (id = start_year::text || '-' || (start_year+1)::text || '-s' || semester::text)
);
INSERT INTO planner_periods(id,start_year,semester)
VALUES ('2026-2027-s1',2026,1);
CREATE TABLE planner_period_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  active_period_id text NOT NULL REFERENCES planner_periods(id)
);
INSERT INTO planner_period_state(active_period_id) VALUES ('2026-2027-s1');

-- Never silently default to the active period for a write from an old client.
CREATE FUNCTION mars_request_period() RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE p text := nullif(current_setting('mars.request_period',true),'');
BEGIN
  IF p IS NULL THEN RAISE EXCEPTION 'Missing planner period context'; END IF;
  RETURN p;
END $$;

CREATE TABLE planner_period_students (
  period_id text NOT NULL REFERENCES planner_periods(id),
  student_id varchar(50) NOT NULL,
  planner_type varchar(10) NOT NULL CHECK(planner_type IN ('middle','senior')),
  display_name varchar(120),
  grade smallint CHECK(grade BETWEEN 5 AND 11),
  is_active boolean NOT NULL,
  PRIMARY KEY(period_id,student_id)
);
INSERT INTO planner_period_students(period_id,student_id,planner_type,display_name,is_active)
SELECT '2026-2027-s1',student_id,planner_type,display_name,is_active FROM users;
CREATE TABLE planner_period_staff (
  period_id text NOT NULL REFERENCES planner_periods(id),
  staff_id bigint NOT NULL,
  login text NOT NULL,
  role text NOT NULL,
  PRIMARY KEY(period_id,staff_id)
);
INSERT INTO planner_period_staff SELECT '2026-2027-s1',id,login,role FROM staff_users;

-- Preserve surrogate id PKs and extend all natural unique keys. Abort on
-- an unknown expression/partial/covering unique index instead of guessing.
DO $$
DECLARE t text; k record; cols text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'planner_entries','planner_attachments','planner_submissions',
    'tutor_comments','tutor_spread_reviews','student_planner_access',
    'spread_assignments','spread_text_overrides','calendar_events',
    'staff_student_assignments'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN period_id text',t);
    EXECUTE format('UPDATE %I SET period_id=$1',t) USING '2026-2027-s1';
    EXECUTE format('ALTER TABLE %I ALTER COLUMN period_id SET NOT NULL, ALTER COLUMN period_id SET DEFAULT mars_request_period(), ADD FOREIGN KEY(period_id) REFERENCES planner_periods(id)',t);
    FOR k IN
      SELECT c.conname,c.contype, array_agg(a.attname::text ORDER BY u.ord) AS names,
        string_agg(quote_ident(a.attname),',' ORDER BY u.ord) AS quoted
      FROM pg_constraint c
      JOIN LATERAL unnest(c.conkey) WITH ORDINALITY u(attnum,ord) ON true
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=u.attnum
      WHERE c.conrelid=to_regclass('public.'||t) AND c.contype IN ('p','u')
      GROUP BY c.conname,c.contype
    LOOP
      IF k.names=ARRAY['id']::text[] THEN CONTINUE; END IF;
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',t,k.conname);
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s(period_id,%s)',t,k.conname,
        CASE WHEN k.contype='p' THEN 'PRIMARY KEY' ELSE 'UNIQUE' END,k.quoted);
    END LOOP;
    FOR k IN
      SELECT ci.relname AS name,i.indpred IS NOT NULL AS partial,
        i.indexprs IS NOT NULL AS expr,i.indnkeyatts<>i.indnatts AS covering,
        array_agg(a.attname::text ORDER BY u.ord) AS names,
        string_agg(quote_ident(a.attname),',' ORDER BY u.ord) AS quoted
      FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid
      JOIN LATERAL unnest(i.indkey) WITH ORDINALITY u(attnum,ord) ON true
      LEFT JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=u.attnum
      WHERE i.indrelid=to_regclass('public.'||t) AND i.indisunique
      AND NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conindid=i.indexrelid)
      GROUP BY ci.relname,i.indpred IS NOT NULL,i.indexprs IS NOT NULL,i.indnkeyatts<>i.indnatts
    LOOP
      IF k.names=ARRAY['id']::text[] THEN CONTINUE; END IF;
      IF k.partial OR k.expr OR k.covering THEN RAISE EXCEPTION 'Inspect unsupported unique index % on %',k.name,t; END IF;
      EXECUTE format('DROP INDEX %I',k.name);
      EXECUTE format('CREATE UNIQUE INDEX %I ON %I(period_id,%s)',k.name,t,k.quoted);
    END LOOP;
    EXECUTE format('CREATE INDEX %I ON %I(period_id)',t||'_period_idx',t);
  END LOOP;
END $$;

-- Existing owner/superuser cannot accidentally write to archived rows through
-- normal DML. The state row lock serializes rollover with ordinary writes.
CREATE FUNCTION mars_guard_period_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active_id text; context_id text := nullif(current_setting('mars.write_period',true),'');
BEGIN
  SELECT active_period_id INTO active_id FROM planner_period_state WHERE singleton FOR SHARE;
  IF context_id IS NULL OR context_id IS DISTINCT FROM active_id THEN
    RAISE EXCEPTION 'Planner write without active period context' USING ERRCODE='55000';
  END IF;
  IF TG_OP <> 'INSERT' AND OLD.period_id IS DISTINCT FROM active_id THEN
    RAISE EXCEPTION 'Archived planner is read-only' USING ERRCODE='55000';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.period_id IS DISTINCT FROM active_id THEN
    RAISE EXCEPTION 'Archived planner is read-only' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION mars_no_truncate_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'TRUNCATE forbidden on period data' USING ERRCODE='55000'; END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'planner_entries','planner_attachments','planner_submissions','tutor_comments',
    'tutor_spread_reviews','student_planner_access','spread_assignments',
    'spread_text_overrides','calendar_events','staff_student_assignments',
    'planner_period_students','planner_period_staff'
  ] LOOP
    EXECUTE format('CREATE TRIGGER mars_period_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION mars_guard_period_write()',t);
    EXECUTE format('CREATE TRIGGER mars_period_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION mars_no_truncate_period()',t);
  END LOOP;
END $$;
-- The existing production application role is documented in 001/002.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mars_app') THEN
   GRANT SELECT,INSERT,UPDATE ON planner_periods,planner_period_state,planner_period_students,planner_period_staff TO mars_app;
 END IF;
END $$;
COMMIT;
