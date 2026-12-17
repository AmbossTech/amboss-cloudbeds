-- Credentials are encrypted with CREDENTIALS_ENCRYPTION_KEY only. The old
-- database-held fallback key is dropped, but only when it was never written, so
-- no saved credential can lose the key that decrypts it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_keystore) THEN
    DROP TABLE app_keystore;
  END IF;
END
$$;
