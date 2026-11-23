CREATE TABLE subjects (
  id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code  VARCHAR(50)  NOT NULL,
  title VARCHAR(150) NOT NULL
);
CREATE UNIQUE INDEX idx_subjects_code ON subjects (lower(code));

CREATE TABLE sections (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(50) NOT NULL
);
CREATE UNIQUE INDEX idx_sections_name ON sections (lower(name));

INSERT INTO subjects (code, title)
  SELECT DISTINCT ON (lower(subject_code)) subject_code, subject_code FROM class_schedules ORDER BY lower(subject_code), subject_code;
INSERT INTO sections (name)
  SELECT DISTINCT ON (lower(section)) section FROM class_schedules WHERE section IS NOT NULL AND section <> '' ORDER BY lower(section), section;

ALTER TABLE class_schedules ADD COLUMN subject_id UUID REFERENCES subjects(id);
ALTER TABLE class_schedules ADD COLUMN section_id UUID REFERENCES sections(id);
UPDATE class_schedules cs SET subject_id = sj.id FROM subjects sj WHERE lower(sj.code) = lower(cs.subject_code);
UPDATE class_schedules cs SET section_id = sc.id FROM sections sc WHERE lower(sc.name) = lower(cs.section);
ALTER TABLE class_schedules ALTER COLUMN subject_id SET NOT NULL;
ALTER TABLE class_schedules DROP COLUMN subject_code;
ALTER TABLE class_schedules DROP COLUMN section;
