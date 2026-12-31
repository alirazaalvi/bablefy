# Publish approved translations to GitHub

Open **Projects → Your project → Repository sync**. Choose GitHub and set the repository, target branch, and locale file path pattern. Choose **Pull and push** or **Push only**. Save a GitHub access token with repository Contents and Pull requests write access, then turn on **Open or update a pull request on approval** and save the repository settings.

The next approval in the organization's default environment queues an export. The normal job worker groups approvals that arrive before the job starts. It exports approved translations in that environment and opens a pull request only when the generated files differ from the target branch. Later approvals update the same open pull request. After it is merged or closed, the next export with changes can open a new pull request. Bablefy never merges the pull request.

Keep manual changes on a separate branch. Bablefy regenerates its managed branch from the current target branch and the approved translations. Drafts and approvals in other environments stay out of this export. The separate **Open pull request** button and existing workflow publishing remain available.

The setting starts off for existing projects. Turning it off stops queued jobs before they begin provider work. If the repository, target branch, locale path pattern, or default environment changes before the job runs, the job skips that approval. A later approval uses the new destination.
