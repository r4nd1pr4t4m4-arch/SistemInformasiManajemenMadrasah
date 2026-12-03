-- SiM-M Migration 0061: Policy Self-Read RLS untuk teachers_staff
-- Mengizinkan pengguna terautentikasi membaca baris GTK miliknya sendiri (auth.uid() = profile_id),
-- selaras dengan policy self-read pada tabel profiles dan user_roles (Migration 0002).

DROP POLICY IF EXISTS "Users can view own teacher profile" ON public.teachers_staff;
CREATE POLICY "Users can view own teacher profile"
  ON public.teachers_staff FOR SELECT
  TO authenticated
  USING (auth.uid() = profile_id);
