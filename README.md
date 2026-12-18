
### Backend startup

## make sure ur system have , docker , nodejs installed
-

From columbus_backend run the following command to start the backend server:
First, make sure you have the required services running. You can start them using Docker 
## Compose:
```
docker compose up -d postgres redis mailpit

```

## Start authentication service:run this inside the auth-service folder
```
pnpm start:dev

```

## Stop the container:
```
docker compose down

```