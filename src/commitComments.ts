import type { Octokit } from "@octokit/core";
import type { Branch, Params, Repo } from "./types";

type Commit = {
  commitSHA: string;
};

type CommentTag = {
  commentTag: string;
};

type CommentBody = {
  commentBody: string;
};

type CommentId = {
  commentId: number;
};

export class TaggedCommitComments {
  private readonly repo: Repo;
  private readonly octokit: Octokit;
  private readonly headers: Record<string, string>;

  constructor(repo: Repo, octokit: Octokit, headers: Record<string, string>) {
    this.repo = repo;
    this.octokit = octokit;
    this.headers = headers;
  }

  static formatCommentMessage(
    messageTemplate: string,
    branch: Branch,
    config: Pick<Params, "daysBeforeBranchStale" | "daysBeforeBranchDelete">,
    repo: Repo,
    username: string,
  ) {
    const serverUrl = process.env.GITHUB_SERVER_URL ?? "https://github.com";
    return messageTemplate
      .replace(/[{]branchName[}]/g, branch.branchName)
      .replace(
        /[{]branchUrl[}]/g,
        `${serverUrl}/${encodeURIComponent(repo.owner)}/${encodeURIComponent(
          repo.repo,
        )}/tree/${encodeURIComponent(branch.branchName)}`,
      )
      .replace(/[{]repoOwner[}]/g, repo.owner)
      .replace(/[{]repoName[}]/g, repo.repo)
      .replace(/[{]author[}]/g, username)
      .replace(
        /[{]daysBeforeBranchStale[}]/g,
        String(config.daysBeforeBranchStale),
      )
      .replace(
        /[{]daysBeforeBranchDelete[}]/g,
        String(config.daysBeforeBranchDelete),
      );
  }

  async getCommitCommentsWithTag({
    commentTag,
    commitSHA,
  }: Commit & CommentTag) {
    const messages = (
      await this.octokit.request(
        "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments",
        {
          headers: this.headers,
          ...this.repo,
          commit_sha: commitSHA,
        },
      )
    ).data;

    return messages.filter((comment) =>
      comment.body.startsWith(`[${commentTag}]`),
    );
  }

  async addCommitComments({
    commentTag,
    commentBody,
    commitSHA,
  }: Commit & CommentTag & CommentBody) {
    const body = `[${commentTag}]\r\n\r\n${commentBody}`;
    await this.octokit.request(
      "POST /repos/{owner}/{repo}/commits/{commit_sha}/comments",
      {
        headers: this.headers,
        ...this.repo,
        commit_sha: commitSHA,
        body,
      },
    );
  }

  async deleteCommitComments({ commentId }: CommentId) {
    return this.octokit.request(
      "DELETE /repos/{owner}/{repo}/comments/{comment_id}",
      {
        headers: this.headers,
        ...this.repo,
        comment_id: commentId,
      },
    );
  }

  async getBranch(branch: Branch) {
    const ref = branch.prefix.replace(/^refs\//, "") + branch.branchName;
    return this.octokit.request("GET /repos/{owner}/{repo}/git/refs/{ref}", {
      headers: this.headers,
      ...this.repo,
      ref,
    });
  }

  async deleteBranch(branch: Pick<Branch, "prefix" | "branchName">) {
    const ref = branch.prefix.replace(/^refs\//, "") + branch.branchName;
    return this.octokit.request("DELETE /repos/{owner}/{repo}/git/refs/{ref}", {
      headers: this.headers,
      ...this.repo,
      ref,
    });
  }

  async deleteBranchAtCommit(repositoryId: string, name: string, oid: string) {
    return this.octokit.graphql(
      `mutation ($input: UpdateRefsInput!) {
        updateRefs(input: $input) { clientMutationId }
      }`,
      {
        headers: this.headers,
        input: {
          repositoryId,
          refUpdates: [
            {
              name: `refs/heads/${name}`,
              beforeOid: oid,
              afterOid: "0000000000000000000000000000000000000000",
            },
          ],
        },
      },
    );
  }

  async closePullRequest(pullNumber: number) {
    return this.octokit.request(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      {
        headers: this.headers,
        ...this.repo,
        pull_number: pullNumber,
        state: "closed",
      },
    );
  }

  async addPullRequestLabel(pullNumber: number, label: string) {
    return this.octokit.request(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      {
        headers: this.headers,
        ...this.repo,
        issue_number: pullNumber,
        labels: [label],
      },
    );
  }

  async removePullRequestLabel(pullNumber: number, label: string) {
    return this.octokit.request(
      "DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}",
      {
        headers: this.headers,
        ...this.repo,
        issue_number: pullNumber,
        name: label,
      },
    );
  }

  async getProtectedBranches() {
    const { data } = await this.octokit.request(
      "GET /repos/{owner}/{repo}/branches?protected=true",
      {
        headers: this.headers,
        ...this.repo,
      },
    );

    return data;
  }
}
