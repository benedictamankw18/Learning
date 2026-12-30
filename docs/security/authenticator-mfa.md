# Authenticator-app MFA

Users can optionally require a time-based authenticator code after their
password at every login. Setup requires the current password and a valid code
from the authenticator app. TOTP follows RFC 6238 with SHA-1, six digits, and a
30-second period; the setup page supplies a manual key and an `otpauth://` link.

The API encrypts authenticator secrets with AES-256-GCM using a key derived
from `MFA_ENCRYPTION_KEY`. Configure a distinct random key of at least 32
characters in each deployment, for example:

```bash
php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
```

Keep the value stable and in the deployment secret manager, not in source
control. Losing or rotating it makes enrolled TOTP secrets undecryptable.

Recovery codes are generated at enrollment and when regenerated. They are
returned once, stored only as password hashes, and each code can be used once
for login, recovery-code regeneration, or disabling MFA. Login challenges
expire after five minutes and allow at most five attempts each; repeated
failures also trigger a temporary account lock.

For a fresh database, `db/init/07-user-mfa.sql` creates the required tables.
For an existing Docker database, back it up, rebuild/recreate the API and
frontend images so they include the MFA code, then run:

```bash
docker compose build api frontend
docker compose up -d api frontend
docker compose exec -T api php /var/www/html/migrations/create_user_mfa_tables.php
```
