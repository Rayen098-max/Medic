-- Restrict patients table RLS so physios can only read/write their own rows (by physio_id),
-- while admins/managers can read/write all.
-- Public customer portal (/r/:id) uses get_public_patient_by_id(uuid) RPC instead of broad SELECT.

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;

-- Drop overly permissive existing policies (if any)
DROP POLICY IF EXISTS "Enable read access for all users" ON public.patients;
DROP POLICY IF EXISTS "Allow public read access" ON public.patients;
DROP POLICY IF EXISTS "Authenticated users can read all patients" ON public.patients;
DROP POLICY IF EXISTS "Physios read own patients" ON public.patients;
DROP POLICY IF EXISTS "Physios insert own patients" ON public.patients;
DROP POLICY IF EXISTS "Physios update own patients" ON public.patients;

CREATE POLICY "Physios read own patients"
  ON public.patients
  FOR SELECT
  TO authenticated
  USING (
    physio_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
        AND profiles.role IN ('admin', 'manager')
    )
  );

CREATE POLICY "Physios insert own patients"
  ON public.patients
  FOR INSERT
  TO authenticated
  WITH CHECK (
    physio_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
        AND profiles.role IN ('admin', 'manager')
    )
  );

CREATE POLICY "Physios update own patients"
  ON public.patients
  FOR UPDATE
  TO authenticated
  USING (
    physio_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
        AND profiles.role IN ('admin', 'manager')
    )
  )
  WITH CHECK (
    physio_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
        AND profiles.role IN ('admin', 'manager')
    )
  );

-- Secure single-record RPC for unauthenticated customer portal (/r/:id)
CREATE OR REPLACE FUNCTION public.get_public_patient_by_id(p_id uuid)
RETURNS SETOF public.patients
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT *
  FROM public.patients
  WHERE id = p_id
    AND deleted_at IS NULL
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_patient_by_id(uuid) TO anon, authenticated;
