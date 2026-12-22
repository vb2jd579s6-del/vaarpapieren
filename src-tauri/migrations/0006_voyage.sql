-- Voyages: one passage from port to port, aboard a vessel. A port is stored by name, with its number
-- when it was picked from the port list. Dates and times are local to the port.
CREATE TABLE voyage (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  vessel_id       INTEGER NOT NULL REFERENCES vessel (id),
  from_port       TEXT NOT NULL,
  from_port_id    INTEGER,
  to_port         TEXT NOT NULL,
  to_port_id      INTEGER,
  departure_date  TEXT NOT NULL,
  departure_time  TEXT,
  arrival_date    TEXT, -- empty while under way
  arrival_time    TEXT,
  distance_nm     REAL,
  cargo           TEXT,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (arrival_date IS NULL OR arrival_date >= departure_date)
);

CREATE INDEX idx_voyage_departure ON voyage (departure_date);
CREATE INDEX idx_voyage_vessel ON voyage (vessel_id);
