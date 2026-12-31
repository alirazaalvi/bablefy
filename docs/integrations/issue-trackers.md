# Create a Jira or Linear issue from a string

In the string editor, open **Issues** and expand **Create in Jira or Linear**. You need permission to edit translations and a personal credential with issue creation access in the tracker.

- **Jira Cloud** needs your Atlassian site name (the part before `.atlassian.net`), account email, API token, project key and numeric issue type ID. Use an issue type that can be created with the default fields.
- **Linear** needs a personal API key and a team UUID. Use Linear's **Copy model UUID** command on the team.

The provider receives the string key, locale and the note you enter. Add only information you want to share with that tracker. Your credential is sent for that request and is not saved by Bablefy. The existing **Link** field still works for already-created issues.

If the tracker creates an issue and Bablefy cannot save the link, the editor shows the issue URL so you can link it manually. If a request ends without confirmation, check the tracker before creating another issue.

See the [Jira Cloud issue API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post) and the [Linear GraphQL guide](https://linear.app/developers/graphql).
