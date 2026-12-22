-- Vessels get a list of their own, filled from the periods aboard; each period points to its vessel.
-- Periods are taken to be on the same vessel when name and IMO number agree. A period without an
-- IMO number joins the vessel with the same name.
CREATE TABLE vessel (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  vessel_type  TEXT,
  imo_number   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT INTO vessel (name, imo_number)
SELECT MIN(trim(vessel_name)), trim(imo_number) FROM sea_service
WHERE trim(coalesce(imo_number, '')) <> ''
GROUP BY lower(trim(vessel_name)), trim(imo_number);

INSERT INTO vessel (name)
SELECT MIN(trim(vessel_name)) FROM sea_service
WHERE lower(trim(vessel_name)) NOT IN (SELECT lower(name) FROM vessel)
GROUP BY lower(trim(vessel_name));

CREATE TABLE sea_service_new (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  vessel_id             INTEGER NOT NULL REFERENCES vessel (id),
  rank                  TEXT,
  sign_on               TEXT NOT NULL,
  sign_off              TEXT,
  notes                 TEXT,
  counts_for_internship INTEGER NOT NULL DEFAULT 0,
  planned_sign_off      TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (sign_off IS NULL OR sign_off >= sign_on)
);

INSERT INTO sea_service_new (id, vessel_id, rank, sign_on, sign_off, notes, counts_for_internship, planned_sign_off, created_at, updated_at)
SELECT s.id,
       coalesce(
         (SELECT MIN(v.id) FROM vessel v
          WHERE lower(v.name) = lower(trim(s.vessel_name)) AND coalesce(v.imo_number, '') = trim(coalesce(s.imo_number, ''))),
         (SELECT MIN(v.id) FROM vessel v WHERE lower(v.name) = lower(trim(s.vessel_name)))
       ),
       s.rank, s.sign_on, s.sign_off, s.notes, s.counts_for_internship, s.planned_sign_off, s.created_at, s.updated_at
FROM sea_service s;

-- The type as entered with the latest period that has one.
UPDATE vessel SET vessel_type = (
  SELECT s.vessel_type FROM sea_service s JOIN sea_service_new n ON n.id = s.id
  WHERE n.vessel_id = vessel.id AND s.vessel_type IS NOT NULL ORDER BY s.sign_on DESC, s.id DESC LIMIT 1
);

DROP TABLE sea_service;
ALTER TABLE sea_service_new RENAME TO sea_service;
CREATE INDEX idx_sea_service_sign_on ON sea_service (sign_on);
CREATE INDEX idx_sea_service_vessel ON sea_service (vessel_id);
