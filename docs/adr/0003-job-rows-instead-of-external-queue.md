# Background work runs as job rows processed in bounded batches

Runs, imports, repository syncs and webhook deliveries are rows with status and cursors, processed by authenticated worker endpoints in bounded batches. We chose this over an external queue to avoid a new infrastructure dependency on a serverless runtime; the cost is polling latency (up to a few seconds) and less throughput headroom. Revisit if sustained volume exceeds what batch workers can drain.
