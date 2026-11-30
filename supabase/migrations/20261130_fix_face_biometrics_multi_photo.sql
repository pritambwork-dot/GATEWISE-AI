-- Fix face_biometrics to allow multiple active photos/embeddings per person_id
-- while preventing duplicate embeddings per photo_id and speeding up active lookups.

ALTER TABLE face_biometrics
    DROP CONSTRAINT IF EXISTS face_biometrics_person_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_face_biometrics_photo_id_unique
    ON face_biometrics(photo_id)
    WHERE photo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_face_biometrics_person_active
    ON face_biometrics(person_id, is_active);
