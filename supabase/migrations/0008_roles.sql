-- =========================================================
-- 0008_roles.sql — read-only auditor role
--   Kept in its own migration: a new enum value cannot be
--   used in the same transaction that adds it.
-- =========================================================

alter type user_role add value if not exists 'auditor';
