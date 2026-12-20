ALTER TABLE auth_tokens ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE auth_tokens ADD CONSTRAINT auth_token_attempts CHECK (attempts BETWEEN 0 AND 5);
-- Previously issued verification links are deliberately retired; reset links remain valid.
DELETE FROM auth_tokens WHERE purpose = 'VERIFY';
CREATE UNIQUE INDEX auth_tokens_one_verification_code ON auth_tokens ("userId") WHERE purpose = 'VERIFY_OTP';
