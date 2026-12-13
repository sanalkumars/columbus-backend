
### Backend startup

From columbus_backend run the following command to start the backend server:
First, make sure you have the required services running. You can start them using Docker 
## Compose:
```
docker compose up -d postgres redis mailpit

```

## Start authentication service:
```pnpm start:dev
```

## Stop the container:
```docker compose down
```