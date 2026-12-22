-- Internship days: which periods count, and when signing off is planned (sign_off stays the real
-- date). Whoever is aboard now most likely counts these days; earlier periods are ticked by hand,
-- so the total never comes out too high by itself.
ALTER TABLE sea_service ADD COLUMN counts_for_internship INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sea_service ADD COLUMN planned_sign_off TEXT;

UPDATE sea_service SET counts_for_internship = 1 WHERE sign_off IS NULL;
