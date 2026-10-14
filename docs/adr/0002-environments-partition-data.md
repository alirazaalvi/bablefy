# Environments partition project data

Production, Staging and Dev are an `environment` column on keys, not labels for export targets or separate projects. Each environment has its own keys and translations, and Staging is promoted to Production by an upsert RPC. We chose this over a label (cannot hold diverging text) and over separate projects (duplicates locales, assignments and workflows). Reversing it later means migrating every key and translation row.
