
# Columbus Backend

Columbus provides authentication and AI-powered knowledge capabilities as separate
backend services.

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

## AI Service

The AI Service is a FastAPI application that provides Columbus's AI and knowledge
assistant APIs. It validates access tokens through the Auth Service JWKS endpoint,
checks role and organization context, and uses PostgreSQL for persisted data.

- Health: `GET /health`
- Readiness: `GET /ready`
- Current AI user: `GET /v1/me`
- Swagger UI (development only): `http://localhost:8000/docs`

to run the app locally => 
```
uv run uvicorn app.main:app --port 8000 --reload

<!-- run the below in separate terminal  -->

uv run celery -A app.workers.celery_app worker --pool=solo --loglevel=info
```

Start the AI Service and apply its database migrations:

```powershell
docker compose --profile ai up -d --build ai-migrate ai-service
docker compose logs -f ai-service
```

The service runs at `http://localhost:8000`. Protected routes require
`Authorization: Bearer <accessToken>` with the `ai-knowledge-assistant` audience.

## Services

- Auth API: `http://localhost:3001`
- Swagger UI: `http://localhost:3001/docs`
- Health check: `http://localhost:3001/health`
- Public JWKS: `http://localhost:3001/auth/.well-known/jwks.json`
- AI API: `http://localhost:8000`
- AI Swagger UI: `http://localhost:8000/docs`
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