# Remove Stale Branches

This Github Action will identify stale branches and mark them for deletion after a set period.

By default, branches are identified as stale if their latest commit is older than 90 days.
This is useful for repositories that have many contributors that work on and off, and may forget to cleanup 🧹

# How it works?

This Action look for branches whose last commit is older than a `days-before-branch-stale` days. It will first add a comment on the latest commit, notifying the contributor that their branch is stale. If no action is taken before `days-before-branch-delete` days, the branch will be removed.

This can be prevented by removing the comment, or adding new commits to the branch.

## ⚠️💣 CAUTION

Without setting `dry_run: true`, this action will remove branches. Consider setting `dry_run: true` until you are happy with how this action works.

You can also restrict this action to a subset of your branches using the `restrict-branches-regex` regular expression.

## Inputs

| Input                           | Defaults                                                                                                                                                                                                                                            | Description                                                                                                                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github-token`                  | `${{ secrets.GITHUB_TOKEN }}`                                                                                                                                                                                                                       | PAT for GitHub API authentication.                                                                                                                                                                                                                             |
| `repository`                    | (current repository)                                                                                                                                                                                                                                | Target repository in the format `owner/repo`. Useful for applying cleanup from a centralized workflow. Requires the provided token to have access to the target repository.                                                                                   |
| `dry-run`                       | `false`                                                                                                                                                                                                                                             | Flag that prevents this action from doing any modification to the repository.                                                                                                                                                                                  |
| `exempt-organization`           | (not set)                                                                                                                                                                                                                                           | Name of a Github organization. Branches for which the latest committer belongs to this organization will be exempt from cleanup.                                                                                                                               |
| `restrict-branches-regex`       | `^.*$`                                                                                                                                                                                                                                              | Regular expression defining the branch names that should be considered for cleanup.                                                                                                                                                                            |
| `exempt-branches-regex`         | `^(main\|master)$`                                                                                                                                                                                                                                  | Regular expression defining branch names that are exempt from cleanup, out of the ones selected for cleanup using `restrict-branches-regex`.                                                                                                                   |
| `exempt-authors-regex`          | (not set)                                                                                                                                                                                                                                           | Regular expression defining authors who are exempt from cleanup.                                                                                                                                                                                               |
| `exempt-protected-branches`     | `true`                                                                                                                                                                                                                                              | Whether protected branches are exempted                                                                                                                                                                                                                        |
| `stale-branch-message`          | `@{author} Your branch [{branchName}]({branchUrl}) hasn't been updated in the last 60 days and is marked as stale. It will be removed in a week.\r\nIf you want to keep this branch around, delete this comment or add new commits to this branch.` | Template for commit comments notifying the author that their branch will be removed.                                                                                                                                                                           |
| `days-before-branch-stale`      | `90`                                                                                                                                                                                                                                                | Number of days since the last commit before a branch is considered stale. Once stale, this action will leave a comment on the last commit, marking the branch as stale.                                                                                        |
| `days-before-branch-delete`     | `7`                                                                                                                                                                                                                                                 | Number of days before a stale branch is removed. Set to 0 to remove immediately.                                                                                                                                                                               |
| `operations-per-run`            | `10`                                                                                                                                                                                                                                                | Maximum number of branches to mutate in any run of this action. Branches that are already marked stale and are not old enough to delete do not count toward this limit.                                                                                        |
| `operation-delay-ms`            | `0`                                                                                                                                                                                                                                                 | Milliseconds to wait after each write operation, such as creating a stale branch comment or deleting a branch/comment.                                                                                                                                         |
| `secondary-rate-limit-retries`  | `0`                                                                                                                                                                                                                                                 | Number of times to retry a write operation after GitHub returns a secondary rate limit response.                                                                                                                                                               |
| `secondary-rate-limit-retry-ms` | `60000`                                                                                                                                                                                                                                             | Milliseconds to wait before retrying a write operation when GitHub returns a secondary rate limit response without a retry-after header.                                                                                                                       |
| `ignore-unknown-authors`        | `false`                                                                                                                                                                                                                                             | Whether to abort early when a commit author cannot be identified. By default, stop early since this may indicate that the token used to run the action doesn't have the right privileges. Set to true and define a default recipient instead if not a concern. |
| `default-recipient`             | (not set)                                                                                                                                                                                                                                           | When `ignore-unknown-authors` is `true`, use this login as the author to notify when the branch becomes stale.                                                                                                                                                 |
| `remap-authors`                 | (not set)                                                                                                                                                                                                                                           | A JSON formatted string that can remap branch authors onto the ones that will be notified. This can be useful when people are on longer leave.                                                                                                                 |
| `ignore-branches-with-open-prs` | `false`                                                                                                                                                                                                                                             | When `ignore-branches-with-open-prs` is `true`, branches with open PRs will be ignored.                                                                                                                                                                        |
| `close-open-prs-before-branch-delete` | `false`                                                                                                                                                                                                                                      | When `true`, close associated open PRs before deleting a stale branch. Requires `pull-requests: write`; a failed close leaves the branch intact for retry.                                                                                                  |
| `close-stale-pull-requests` | `false` | Mark inactive open pull requests with the stale label. After at least 14 more days without activity, close the pull request and delete its source branch if safe. Applies to every base branch. |
| `days-before-pull-request-stale` | `45` | Positive whole number of days without activity before an open pull request is stale. Applies when `close-stale-pull-requests` is enabled. |
| `stale-pull-request-label` | `stale`                                                                                                                                                                                                                                                       | Existing label used to mark an inactive PR before it is closed.                                                                                                                                                                           |
| `pull-request-operations-per-run` | `10`                                                                                                                                                                                                                                                 | Maximum number of PR labels or closures to perform per run.                                                                                                                                                                               |

Raising the pull request threshold does not reset existing stale labels. Remove
the stale label before the next run to keep a previously marked pull request open.

### Tokens replaced in `stale-branch-message`

The following tokens are replaced when composing a comment on a stale branch:

| Token                    | Description                                                                                                                                                                    | Example                                                                      |
| ------------------------ | -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------  | ---------------------------------------------------------------------------- |
| {branchName}             | The name of the branch slated for removal                                                                                                                                      | `fix/my-branch-123`                                                          |
| {branchUrl}              | A url pointing to the branch slated for removal                                                                                                                                | `https://github.com/fpicalausa/remove-stale-branches/tree/fix/my-branch-123` |
| {repoOwner}              | The name of the owner (organization or individual) of the repo                                                                                                                 | `fpicalausa`                                                                 |
| {repoName}               | The name of the repo                                                                                                                                                           | `remove-stale-branches`                                                      |
| {author}                 | The author of the last commit on the branch to be removed, the `default-recipient` if the author cannot be resolved or the remapped username, as per the `remap-authors` input | `fpicalausa`                                                                 |
| {daysBeforeBranchStale}  | The number of days before a branch is considered stale                                                                                                                         | `60`                                                                         |
| {daysBeforeBranchDelete} | The number of days before a branch marked for removal gets deleted                                                                                                             | `7`                                                                          |

## Example usage

The follow examples show how you can use this action.

### Default configuration

This configuration will mark all branches (except for main/master) as stale after 90 days. After 7 more days, it will remove the branch.

```yml
on:
  schedule:
    - cron: "0 0 * * *" # Everday at midnight

jobs:
  remove-stale-branches:
    name: Remove Stale Branches
    runs-on: ubuntu-latest
    steps:
      - uses: fpicalausa/remove-stale-branches@v1.6.0
        with:
          dry-run: true # Check out the console output before setting this to false
```

### Cleanup branches from people who left an organization

This configuration will remove branches of people who are not longer part of the acme-inc organization after two weeks, except for [dependabot](https://github.com/dependabot).

```yml
on:
  schedule:
    - cron: "0 0 * * *" # Everday at midnight

jobs:
  remove-stale-branches:
    name: Remove Stale Branches
    runs-on: ubuntu-latest
    steps:
      - uses: fpicalausa/remove-stale-branches@v1.6.0
        with:
          dry-run: true # Check out the console output before setting this to false
          exempt-organization: "acme-inc"
          exempt-authors-regex: "^dependabot"
          days-before-branch-stale: 7
          days-before-branch-delete: 7
```

# Required scopes

The required scopes for the github token are:

```
contents: write
actions: read
pull-requests: read
```

Content write access is needed to read branches and commits, and also comment on those branches when they are stale.

Pull request read access is needed to understand if a branch is still attached to an open pull request.

When `close-open-prs-before-branch-delete` is enabled, change
`pull-requests: read` to `pull-requests: write`.

When `close-stale-pull-requests` is enabled, grant `contents: write`,
`pull-requests: write`, and `issues: write`. This mode inspects every open
PR, regardless of its base branch. The action labels PRs after 45 days of
inactivity by default. It closes them on the first eligible run at least 14
days after the label. New activity clears the stale label. Runs that wait for
the grace period do not use the PR operation limit. The action closes eligible
PRs and clears stale labels before it applies new stale labels.

Use a label reserved for this action. Do not apply it by hand or share it with
another workflow. The label starts the 14-day grace period.

The action checks the source branch after closing the PR. It keeps branches
that changed, belong to a fork, are exempt, or still serve as the source or
target of an open PR. It also keeps the default branch and branches that GitHub
protects from deletion. If a branch stays behind, it can qualify for normal
branch cleanup later.

When stale PR cleanup is enabled, normal branch cleanup skips branches with
open PRs. It cannot bypass the PR grace period. When stale PR cleanup is off,
`close-open-prs-before-branch-delete` can close associated open PRs before
deleting a stale branch.

# Why not using (your favorite action) instead?

There are many other actions to remove stale branches out there. Some just [remove branches](https://github.com/beatlabs/delete-old-branches-action), no question asked. Others close the branches out [through a PR](https://github.com/etiennemartin/stale-branch-action).

This action notifies users through a commit comment. There are pros and cons to each approach, pick the one that suits you best!

# Development & Build

To start, install dependencies with `npm install`. The source files live under `src`.

You can run the tool locally by:
1. Set `GITHUB_TOKEN` in a .env file with a PAT with correct access
2. Edit `src/cli.ts` as needed to point to the correct repo
3. Run `src/cli.ts` under `ts-node` as follows:

    ```shell
    source .env && npx ts-node src/cli.ts
    ```

To deploy you changes, start a PR. Don't forget to run `npm run build` and include changes to the `dist` dir in your commit.
