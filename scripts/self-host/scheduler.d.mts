export function runOnce(options: {
  origin: string;
  secret: string;
  fetcher?: (request: Request) => Promise<Response>;
}): Promise<{ path: string; status: number }[]>;
