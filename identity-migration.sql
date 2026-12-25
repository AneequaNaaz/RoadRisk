-- RoadRisk: fictional Aadhaar-style identity matching, NOT UIDAI verification.
-- Run once in Supabase SQL Editor before deploying the updated server.
BEGIN;
CREATE TABLE IF NOT EXISTS public.demo_identities (
    id TEXT PRIMARY KEY CHECK (id IN ('000000000001','000000000002','000000000003')),
    full_name TEXT NOT NULL,
    mobile TEXT NOT NULL CHECK (mobile ~ '^0[0-9]{9}$')
);
ALTER TABLE public.demo_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.demo_identities FROM PUBLIC, anon, authenticated;

INSERT INTO public.demo_identities (id, full_name, mobile) VALUES
    ('000000000001', 'Ananya Sharma', '0000000001'),
    ('000000000002', 'Rahul Kumar', '0000000002'),
    ('000000000003', 'Priya Reddy', '0000000003')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS demo_identity_id TEXT
    REFERENCES public.demo_identities(id);
CREATE UNIQUE INDEX IF NOT EXISTS users_demo_identity_unique
    ON public.users(demo_identity_id);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.users FROM PUBLIC, anon, authenticated;
COMMIT;
