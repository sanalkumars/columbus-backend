
# Columbus Backend

The authentication service provides organization registration, login, OTP verification,
password recovery, refresh/logout sessions, user invitations, and admin user management.

## Prerequisites

- Docker Desktop
- Node.js 22 and pnpm (for local development outside Docker)

## Start with Docker

Run these commands from `columbus-backend`:

```powershell
Copy-Item .env.example .env
docker compose up -d --build auth-migrate auth-service
```

Set `OTP_HMAC_SECRET` in `.env` to a random string of at least 32 characters before
starting the services.

The first startup runs database migrations automatically, then starts the auth service.
If source code changes, rebuild the container:

```powershell
docker compose up -d --build auth-migrate auth-service
docker compose logs -f auth-service
```

## Services

- Auth API: `http://localhost:3001`
- Swagger UI: `http://localhost:3001/docs`
- Health check: `http://localhost:3001/health`
- Public JWKS: `http://localhost:3001/auth/.well-known/jwks.json`
- Mailpit UI: `http://localhost:8025`
- PostgreSQL: `localhost:5432`

## Main API routes

- `POST /auth/register-organization`
- `POST /auth/verify-otp`
- `POST /auth/resend-otp`
- `POST /auth/login`
- `POST /auth/refresh`
- `POST /auth/logout`
- `POST /auth/forgot-password`
- `POST /auth/reset-password`
- `POST /auth/set-password`
- `POST /auth/change-password`
- `GET /auth/me`
- `GET /users`
- `POST /users`
- `PATCH /users/:id`
- `POST /users/:id/resend-invite`

Protected routes require `Authorization: Bearer <accessToken>`.
The refresh token is stored in an HTTP-only `refresh_token` cookie.

## Local development

Start infrastructure, then run the service directly:

```powershell
docker compose up -d postgres redis mailpit
cd services/auth-service
pnpm install
pnpm start:dev
```

JWT key files must exist at `services/auth-service/keys/private.pem` and
`services/auth-service/keys/public.pem`, or be supplied through `JWT_PRIVATE_KEY`
and `JWT_PUBLIC_KEY`.

## Useful commands

```powershell
docker compose ps
docker compose logs -f auth-service
docker compose down

```
# migration is not a harm, it will make sure pending migrations are applied to the database, so run this command after starting the auth-service container
```
docker compose up -d --build auth-service

docker compose logs -f auth-service
```


Run checks inside `services/auth-service`:

```powershell
pnpm test
pnpm typecheck
pnpm lint
pnpm migration:run
```