-- Every class schedule needs a section. Legacy rows without one are parked under 'UNASSIGNED' so the custodian can correct them.
INSERT INTO sections (name)
  SELECT 'UNASSIGNED' WHERE EXISTS (SELECT 1 FROM class_schedules WHERE section_id IS NULL)
  ON CONFLICT (lower(name)) DO NOTHING;
UPDATE class_schedules SET section_id = (SELECT id FROM sections WHERE lower(name) = 'unassigned') WHERE section_id IS NULL;
ALTER TABLE class_schedules ALTER COLUMN section_id SET NOT NULL;
