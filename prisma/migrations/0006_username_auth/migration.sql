-- Preserve existing accounts, emails and verification history; new accounts need no email.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
-- Retired authentication challenges must not remain usable after this change.
DELETE FROM auth_tokens WHERE purpose IN ('VERIFY', 'VERIFY_OTP', 'RESET');
