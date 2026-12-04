CREATE TABLE IF NOT EXISTS spike_kpi (
  name text PRIMARY KEY,
  value numeric NOT NULL
);

INSERT INTO spike_kpi (name, value) VALUES ('dau', 42)
ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value;
