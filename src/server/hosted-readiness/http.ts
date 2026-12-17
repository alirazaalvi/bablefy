import { storageLocation } from "./location";

/** Location is public configuration, but disclosed only to a signed-in session. */
export async function hostedReadiness(
  request: Request,
  deps: {
    authenticate: (request: Request) => Promise<boolean>;
    env: Record<string, string | undefined>;
  },
) {
  const headers = { "cache-control": "no-store" };
  if (!(await deps.authenticate(request)))
    return Response.json({ error: "Not signed in" }, { status: 401, headers });
  const revision = deps.env["BABLEFY_RELEASE_SHA"];
  return Response.json(
    {
      ...storageLocation(deps.env),
      ...(revision && /^[a-f0-9]{40}$/.test(revision) ? { revision } : {}),
    },
    { headers },
  );
}
