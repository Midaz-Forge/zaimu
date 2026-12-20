# Development Compose health

Each development service (see [the dev stack](dev-stack.md)) probes only what it depends on every 30 seconds:

| Service    | Probe                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| `prepare`  | the `/tmp/dev-prepare-ready` marker, written once install, export, generation and migrations are done |
| `backend`  | API `/health`, PostgreSQL `SELECT 1`, Redis `PING` and an authenticated RabbitMQ connection           |
| `worker`   | PostgreSQL, Redis and RabbitMQ                                                                        |
| `frontend` | Vite HTTP on `PORT`, defaulting to 5173                                                               |

All of a service's checks must pass. Backend probes run concurrently with a six-second overall deadline; three consecutive
failures mark the container unhealthy. A five-minute startup period (ten for `prepare`) allows dependency installation, contract
emission, and migrations to finish.

The backend probe runs from `backend` (`backend/scripts/dev-healthcheck.ts`), so it resolves backend dependencies such as
`amqplib`. Its optional arguments select the checks (`api`, `postgres`, `rabbitmq`, `redis`; none runs all). The variables come from
the service's own environment: the API uses `PORT`, defaulting to 3333; database and Redis URLs must be configured; RabbitMQ
follows the application's localhost fallback. Checks never write database rows, Redis keys, or broker topology. Output contains
service statuses only.

Inspect current health with `docker compose ps`. Inspect recent probe results with:

```sh
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q backend)"
```

Run manually with `docker compose exec backend sh /app/scripts/dev-healthcheck.sh api postgres redis`
(`sh /app/scripts/dev-healthcheck.sh frontend` in the `frontend` service).
After startup grace, three consecutive failed probes send SIGTERM to PID 1.
Docker init forwards it to the service's process; `restart: unless-stopped`
restarts that service, including its startup steps.
A successful probe resets the failure count. Persistent dependency outages cause
repeated restarts with a fresh five-minute grace period each time.
This checks service availability, not worker progress or schema compatibility.
