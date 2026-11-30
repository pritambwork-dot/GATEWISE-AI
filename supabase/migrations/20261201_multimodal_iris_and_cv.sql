-- Multimodal Biometric Fallback (NIR Iris) + Consent & Error Diagnostics Migration

CREATE TABLE IF NOT EXISTS public.iris_biometrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id UUID NOT NULL REFERENCES public.persons(id) ON DELETE CASCADE,
  eye_side VARCHAR(10) NOT NULL CHECK (eye_side IN ('LEFT', 'RIGHT', 'BOTH')),
  algorithm VARCHAR(64) NOT NULL DEFAULT 'GATEWISE-IRIS-GABOR-2048V1',
  template_encrypted TEXT NOT NULL,
  template_hash TEXT NOT NULL,
  quality_score DOUBLE PRECISION NOT NULL CHECK (quality_score >= 0.0 AND quality_score <= 1.0),
  nir_hardware_id VARCHAR(128) NOT NULL,
  consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
  consent_timestamp TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  enrolled_by_id VARCHAR(64),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_iris_biometrics_person_active
  ON public.iris_biometrics(person_id, is_active);

CREATE TABLE IF NOT EXISTS public.biometric_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id UUID NOT NULL REFERENCES public.persons(id) ON DELETE CASCADE,
  modality VARCHAR(16) NOT NULL CHECK (modality IN ('FACE', 'IRIS')),
  consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
  consent_text TEXT NOT NULL,
  collected_by_id VARCHAR(64),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_biometric_consents_person
  ON public.biometric_consents(person_id, modality);

ALTER TABLE public.verification_results
  ADD COLUMN IF NOT EXISTS modality_used VARCHAR(24) DEFAULT 'FACE',
  ADD COLUMN IF NOT EXISTS error_code VARCHAR(48);
