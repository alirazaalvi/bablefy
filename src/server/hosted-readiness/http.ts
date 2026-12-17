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
  return Response.json(storageLocation(deps.env), { headers });
}
