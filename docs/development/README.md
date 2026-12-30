# Local development with Docker

Install Docker Engine or Docker Desktop with Docker Compose 2.22 or later. Clone the repository and run this from its root.

```sh
docker compose -f compose.dev.yaml up --build --watch
```

Open [Bablefy on localhost](http://localhost:8080), create an account, and create an organization. The first run downloads images and dependencies, starts PostgreSQL, applies migrations, and starts the Vite development server. You can start with an empty checkout. The development stack generates its own secrets and uses a simulated AI provider by default.

Edit the checked-out source files as usual. Compose Watch syncs your changes into the container and Vite reloads the app. Changes to dependencies, the dev image, migrations, or the startup scripts rebuild the service. Installed packages stay inside the image. Host `.env` and `.dev.vars` files are excluded from the build and file sync. Route generation runs inside the app container, so if you add or rename a file-based route, copy the updated generated route tree back before committing.

```sh
docker compose -f compose.dev.yaml cp app:/app/src/routeTree.gen.ts src/routeTree.gen.ts
```

## Stop or reset the environment

- Press **Ctrl+C** to stop the services. Run the same command to start again. The database and app secrets stay in Docker volumes.
- Run `docker compose -f compose.dev.yaml logs -f app` to see startup and migration logs.
- If port 8080 is in use, run `BABLEFY_DEV_PORT=8081 docker compose -f compose.dev.yaml up --build --watch` and open [localhost on port 8081](http://localhost:8081).
- For a fresh database, run `docker compose -f compose.dev.yaml down --volumes`. This deletes the local development database and secrets.

This configuration is for local development. The app binds to localhost and PostgreSQL has no published host port. To test a real AI provider, start with `BABLEFY_DEV_FAKE_AI=0` and add a test key through the app settings. The development stack does not start a background scheduler or email service. For production installation, use the [self-hosting guide](../self-host/README.md).
