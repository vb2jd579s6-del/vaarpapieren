-- The route the user says was sailed, as JSON (see src/lib/domain/voyageRoute.ts); empty when not chosen yet.
ALTER TABLE voyage ADD COLUMN route TEXT;
