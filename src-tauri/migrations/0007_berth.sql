-- The size of a vessel in metres, to draw it to scale, and where it lay in a port. A berth belongs to
-- the visit to that port on its date; a later one in the same visit means the vessel was shifted.
ALTER TABLE vessel ADD COLUMN length_m REAL;
ALTER TABLE vessel ADD COLUMN breadth_m REAL;

CREATE TABLE berth (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vessel_id   INTEGER NOT NULL REFERENCES vessel (id) ON DELETE CASCADE,
  port        TEXT NOT NULL,
  port_id     INTEGER,
  since_date  TEXT NOT NULL,
  since_time  TEXT,
  name        TEXT,
  lat         REAL NOT NULL, -- the middle of the vessel
  lon         REAL NOT NULL,
  heading     REAL NOT NULL, -- of the bow, in degrees from true north
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX idx_berth_vessel ON berth (vessel_id, since_date);
