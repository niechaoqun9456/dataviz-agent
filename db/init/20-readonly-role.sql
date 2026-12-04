-- The agent connects as agent_ro: it can read the sample schemas and nothing else.
CREATE ROLE agent_ro LOGIN PASSWORD 'agent_ro';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['pagila', 'chinook', 'northwind'] LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO agent_ro', s);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO agent_ro', s);
  END LOOP;
END $$;

ALTER ROLE agent_ro SET default_transaction_read_only = on;
ALTER ROLE agent_ro SET statement_timeout = '10s';
ALTER ROLE agent_ro CONNECTION LIMIT 10;
