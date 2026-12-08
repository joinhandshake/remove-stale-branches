import type { Octokit } from "@octokit/core";
import { subDays } from "date-fns/subDays";
import { getDeletableBranchRepositoryId, readBranches } from "./readBranches";
import { readOpenPullRequest, readOpenPullRequests } from "./readPullRequests";
import { removeStaleBranches } from "./removeStaleBranches";
import type { Branch, Params, PullRequest } from "./types";

jest.mock("./readBranches", () => ({
  getDeletableBranchRepositoryId: jest.fn(),
  readBranches: jest.fn(),
}));

jest.mock("./readPullRequests", () => ({
  readOpenPullRequest: jest.fn(),
  readOpenPullRequests: jest.fn(),
}));

const mockedReadBranches = readBranches as jest.MockedFunction<
  typeof readBranches
>;
const mockedReadOpenPullRequests = readOpenPullRequests as jest.MockedFunction<
  typeof readOpenPullRequests
>;
const mockedReadOpenPullRequest = jest.mocked(readOpenPullRequest);
const mockedGetDeletableBranchRepositoryId = jest.mocked(
  getDeletableBranchRepositoryId,
);

const prDefaults = {
  headBranch: null,
  isInMergeQueue: false,
};

function staleBranch(branchName: string, commitId: string): Branch {
  return {
    date: Date.now() - 120 * 24 * 60 * 60 * 1000,
    branchName,
    prefix: "refs/heads/",
    commitId,
    openPullRequestNumbers: [],
    hasMoreOpenPullRequests: false,
    author: {
      username: "octocat",
      email: "octocat@example.com",
      belongsToOrganization: false,
    },
    isProtected: false,
  };
}

function params(): Params {
  return {
    isDryRun: false,
    daysBeforeBranchStale: 90,
    daysBeforeBranchDelete: 14,
    staleCommentMessage: "@{author} {branchName}",
    protectedBranchesRegex: "^(main|master)$",
    exemptProtectedBranches: true,
    operationsPerRun: 1,
    operationDelayMs: 0,
    secondaryRateLimitRetries: 0,
    secondaryRateLimitRetryMs: 60000,
    repo: {
      owner: "github",
      repo: "octocat",
    },
    ignoreUnknownAuthors: false,
    defaultRecipient: null,
    remapAuthors: {},
    ignoreBranchesWithOpenPRs: false,
    closeOpenPrsBeforeBranchDelete: false,
    closeStalePullRequests: false,
    stalePullRequestLabel: "stale",
    pullRequestOperationsPerRun: 1,
  };
}

describe("removeStaleBranches", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockedReadOpenPullRequests.mockImplementation(async function* () {});
    mockedReadOpenPullRequest.mockImplementation(async (...args) => {
      for await (const pr of readOpenPullRequests(
        args[0],
        args[1],
        args[2],
        args[4],
      )) {
        if (pr.number === args[3]) return pr;
      }
      return null;
    });
  });

  test("does not count already-marked stale branches toward operations-per-run", async () => {
    const alreadyMarkedBranch = staleBranch("already-marked", "sha-1");
    const unmarkedBranch = staleBranch("unmarked", "sha-2");

    mockedReadBranches.mockImplementation(async function* () {
      yield alreadyMarkedBranch;
      yield unmarkedBranch;
    });

    const request = jest.fn(
      async (route: string, options: { commit_sha?: string }) => {
        if (
          route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments"
        ) {
          if (options.commit_sha === "sha-1") {
            return {
              data: [
                {
                  body: "[stale:already-marked]\r\n\r\nalready marked",
                  created_at: new Date().toISOString(),
                  id: 1,
                },
              ],
            };
          }

          return { data: [] };
        }

        if (
          route === "POST /repos/{owner}/{repo}/commits/{commit_sha}/comments"
        ) {
          return { data: { id: 2 } };
        }

        throw new Error(`unexpected request: ${route}`);
      },
    );

    await removeStaleBranches({ request } as unknown as Octokit, params());

    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/commits/{commit_sha}/comments",
      expect.objectContaining({
        commit_sha: "sha-2",
      }),
    );
    expect(request).not.toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
      expect.anything(),
    );
  });

  test("closes associated open PRs before deleting their stale branch", async () => {
    const branch = {
      ...staleBranch("with-open-pr", "sha-1"),
      openPullRequestNumbers: [42],
    };
    mockedReadBranches.mockImplementation(async function* () {
      yield branch;
    });

    const request = jest.fn(async (route: string) => {
      if (route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments") {
        return {
          data: [
            {
              body: "[stale:with-open-pr]\\r\\n\\r\\nalready marked",
              created_at: new Date(
                Date.now() - 15 * 24 * 60 * 60 * 1000,
              ).toISOString(),
              id: 1,
            },
          ],
        };
      }

      return { data: {} };
    });

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeOpenPrsBeforeBranchDelete: true,
    });

    expect(request).toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({ pull_number: 42, state: "closed" }),
    );
    expect(request).toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
      expect.anything(),
    );

    const closeIndex = request.mock.calls.findIndex(
      ([route]) => route === "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
    );
    const deleteBranchIndex = request.mock.calls.findIndex(
      ([route]) => route === "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
    );
    expect(closeIndex).toBeLessThan(deleteBranchIndex);
  });

  test("preserves the existing behavior unless PR closing is enabled", async () => {
    const branch = {
      ...staleBranch("with-open-pr", "sha-1"),
      openPullRequestNumbers: [42],
    };
    mockedReadBranches.mockImplementation(async function* () {
      yield branch;
    });

    const request = jest.fn(async (route: string) => {
      if (route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments") {
        return {
          data: [
            {
              body: "[stale:with-open-pr]\\r\\n\\r\\nalready marked",
              created_at: new Date(
                Date.now() - 15 * 24 * 60 * 60 * 1000,
              ).toISOString(),
              id: 1,
            },
          ],
        };
      }

      return { data: {} };
    });

    await removeStaleBranches({ request } as unknown as Octokit, params());

    expect(request).not.toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.anything(),
    );
    expect(request).toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
      expect.anything(),
    );
  });

  test("does not delete a branch when closing an associated PR fails", async () => {
    const branch = {
      ...staleBranch("with-open-pr", "sha-1"),
      openPullRequestNumbers: [42],
    };
    mockedReadBranches.mockImplementation(async function* () {
      yield branch;
    });

    const request = jest.fn(async (route: string) => {
      if (route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments") {
        return {
          data: [
            {
              body: "[stale:with-open-pr]\\r\\n\\r\\nalready marked",
              created_at: new Date(
                Date.now() - 15 * 24 * 60 * 60 * 1000,
              ).toISOString(),
              id: 1,
            },
          ],
        };
      }

      if (route === "PATCH /repos/{owner}/{repo}/pulls/{pull_number}") {
        throw new Error("unable to close PR");
      }

      return { data: {} };
    });

    await expect(
      removeStaleBranches({ request } as unknown as Octokit, {
        ...params(),
        closeOpenPrsBeforeBranchDelete: true,
      }),
    ).rejects.toThrow("unable to close PR");

    expect(request).not.toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
      expect.anything(),
    );
  });

  test("does not delete a branch when not all associated open PRs are returned", async () => {
    const branch = {
      ...staleBranch("many-open-prs", "sha-1"),
      hasMoreOpenPullRequests: true,
    };
    mockedReadBranches.mockImplementation(async function* () {
      yield branch;
    });

    const request = jest.fn(async (route: string) => {
      if (route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments") {
        return {
          data: [
            {
              body: "[stale:many-open-prs]\\r\\n\\r\\nalready marked",
              created_at: new Date(
                Date.now() - 15 * 24 * 60 * 60 * 1000,
              ).toISOString(),
              id: 1,
            },
          ],
        };
      }
      return { data: {} };
    });

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeOpenPrsBeforeBranchDelete: true,
    });

    expect(request).not.toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/git/refs/{ref}",
      expect.anything(),
    );
  });

  test("still marks a branch stale when it has more open PRs than can be closed", async () => {
    const branch = {
      ...staleBranch("many-open-prs", "sha-1"),
      hasMoreOpenPullRequests: true,
    };
    mockedReadBranches.mockImplementation(async function* () {
      yield branch;
    });

    const request = jest.fn(async (route: string) => {
      if (route === "GET /repos/{owner}/{repo}/commits/{commit_sha}/comments") {
        return { data: [] };
      }
      return { data: {} };
    });

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeOpenPrsBeforeBranchDelete: true,
    });

    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/commits/{commit_sha}/comments",
      expect.objectContaining({ commit_sha: "sha-1" }),
    );
  });

  test("marks inactive PRs across every base branch before closing them", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now() - 120 * 24 * 60 * 60 * 1000,
        baseRefName: "release/legacy",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });

    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      expect.objectContaining({ issue_number: 42, labels: ["stale"] }),
    );
  });

  test.each([
    { daysBeforePullRequestStale: undefined, staleNumbers: [42, 44] },
    { daysBeforePullRequestStale: 75, staleNumbers: [44] },
  ])("uses a separate PR threshold ($daysBeforePullRequestStale)", async ({
    daysBeforePullRequestStale,
    staleNumbers,
  }) => {
    const now = new Date();
    mockedReadBranches.mockImplementation(async function* () {
      yield {
        ...staleBranch("feature", "sha-1"),
        date: subDays(now, 76).getTime(),
      };
    });
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      for (const [number, inactiveDays] of [
        [42, 45],
        [43, 44],
        [44, 76],
      ]) {
        yield {
          ...prDefaults,
          number,
          updatedAt: subDays(now, inactiveDays).getTime(),
          baseRefName: "main",
          hasStaleLabel: false,
          staleLabelAppliedAt: null,
        };
      }
    });

    const request = jest.fn(
      async (_route: string, _options: { issue_number?: number }) => ({
        data: [],
      }),
    );
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      daysBeforePullRequestStale,
      pullRequestOperationsPerRun: 2,
    });

    expect(
      request.mock.calls.map(([route, options]) => [
        route,
        options.issue_number,
      ]),
    ).toEqual(
      staleNumbers.map((number) => [
        "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
        number,
      ]),
    );
  });

  test.each([
    0,
    -1,
    1.5,
    Number.NaN,
    100_000_000_000,
  ])("rejects an invalid PR threshold (%s) before scanning branches", async (daysBeforePullRequestStale) => {
    await expect(
      removeStaleBranches({} as Octokit, {
        ...params(),
        closeStalePullRequests: true,
        daysBeforePullRequestStale,
      }),
    ).rejects.toThrow("days-before-pull-request-stale");

    expect(mockedReadBranches).not.toHaveBeenCalled();
    expect(mockedReadOpenPullRequests).not.toHaveBeenCalled();
  });

  test("clears a label when it cannot verify when it was applied", async () => {
    const now = new Date();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: subDays(now, 60).getTime(),
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: null,
      };
    });

    const request = jest.fn(async () => ({ data: {} }));
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}",
      expect.objectContaining({ issue_number: 42, name: "stale" }),
    );
  });

  test("does not close a PR that reappears after it was labelled in this run", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now() - 120 * 24 * 60 * 60 * 1000,
        baseRefName: "main",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now(),
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: Date.now(),
      };
      yield {
        ...prDefaults,
        number: 43,
        updatedAt: Date.now() - 120 * 24 * 60 * 60 * 1000,
        baseRefName: "main",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 2,
    });

    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      expect.objectContaining({ issue_number: 42, labels: ["stale"] }),
    );
    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      expect.objectContaining({ issue_number: 43, labels: ["stale"] }),
    );
    expect(request).not.toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.anything(),
    );
  });

  test("closes labelled inactive PRs across every base branch", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now() - 120 * 24 * 60 * 60 * 1000,
        baseRefName: "release/legacy",
        hasStaleLabel: true,
        staleLabelAppliedAt: subDays(new Date(), 60).getTime(),
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });

    expect(request).toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({ pull_number: 42, state: "closed" }),
    );
  });

  test("removes the stale label when a PR becomes active again", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now(),
        baseRefName: "release/legacy",
        hasStaleLabel: true,
        staleLabelAppliedAt: subDays(new Date(), 15).getTime(),
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });

    expect(request).toHaveBeenCalledWith(
      "DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}",
      expect.objectContaining({ issue_number: 42, name: "stale" }),
    );
  });

  test.each([
    0, 13, 14,
  ])("enforces the 14-day grace period (%i days since labeling)", async (days) => {
    const labelTime = Date.now() - days * 24 * 60 * 60 * 1000;
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime,
        baseRefName: "release/legacy",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });

    if (days === 14) {
      expect(request).toHaveBeenCalledWith(
        "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
        expect.objectContaining({ pull_number: 42, state: "closed" }),
      );
    } else {
      expect(request).not.toHaveBeenCalled();
    }
  });

  test("does not let the branch sweep bypass the PR grace period", async () => {
    mockedReadBranches.mockImplementation(async function* () {
      yield {
        ...staleBranch("feature", "sha-1"),
        openPullRequestNumbers: [42],
      };
    });
    const labelTime = subDays(new Date(), 1).getTime();
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime,
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
      };
    });
    const request = jest.fn();
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      daysBeforeBranchDelete: 0,
      closeOpenPrsBeforeBranchDelete: true,
      closeStalePullRequests: true,
    });
    expect(request).not.toHaveBeenCalled();
  });

  test("waiting for the grace period does not use the PR limit", async () => {
    const labelTime = subDays(new Date(), 1).getTime();
    const oldActivity = subDays(new Date(), 90).getTime();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime,
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
      };
      yield {
        ...prDefaults,
        number: 43,
        updatedAt: oldActivity,
        baseRefName: "main",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
    });
    const request = jest.fn(async () => ({ data: {} }));
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 1,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      expect.objectContaining({ issue_number: 43 }),
    );
  });

  test.each([
    { scenario: "safe branch", head: "feature/one", safe: true, deleted: true },
    {
      scenario: "unsafe branch",
      head: "feature/one",
      safe: false,
      deleted: false,
    },
    { scenario: "exempt branch", head: "main", safe: true, deleted: false },
    { scenario: "fork", head: null, safe: true, deleted: false },
  ])("closes before checking deletion: $scenario", async ({
    head,
    safe,
    deleted,
  }) => {
    const labelTime = subDays(new Date(), 15).getTime();
    const request = jest.fn(async (_route: string, _parameters: unknown) => ({
      data: {},
    }));
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime + 2000,
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
        headBranch: head === null ? null : { name: head, oid: "sha-1" },
      };
    });
    const graphql = jest.fn(async () => ({}));
    mockedGetDeletableBranchRepositoryId.mockImplementation(async () => {
      expect(request.mock.calls.map(([route]) => route)).toEqual([
        "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      ]);
      return safe ? "repo-id" : null;
    });
    await removeStaleBranches({ request, graphql } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });
    expect(request).toHaveBeenNthCalledWith(
      1,
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({ pull_number: 42, state: "closed" }),
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(graphql).toHaveBeenCalledTimes(deleted ? 1 : 0);
    if (deleted)
      expect(graphql).toHaveBeenCalledWith(
        expect.stringContaining("updateRefs"),
        expect.objectContaining({
          input: {
            repositoryId: "repo-id",
            refUpdates: [
              {
                name: "refs/heads/feature/one",
                beforeOid: "sha-1",
                afterOid: "0000000000000000000000000000000000000000",
              },
            ],
          },
        }),
      );
    if (head === null || head === "main") {
      expect(mockedGetDeletableBranchRepositoryId).not.toHaveBeenCalled();
    }
  });

  test("starts the full grace period at the later timestamp", async () => {
    const now = new Date();
    jest.useFakeTimers({ now });
    try {
      const labelTime = now.getTime() - 14 * 24 * 60 * 60 * 1000;
      mockedReadBranches.mockImplementation(async function* () {});
      mockedReadOpenPullRequests.mockImplementation(async function* () {
        yield {
          ...prDefaults,
          number: 42,
          updatedAt: labelTime + 2000,
          baseRefName: "main",
          hasStaleLabel: true,
          staleLabelAppliedAt: labelTime,
        };
      });
      const request = jest.fn();
      await removeStaleBranches({ request } as unknown as Octokit, {
        ...params(),
        closeStalePullRequests: true,
      });
      expect(request).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test("does not close a PR if activity resumes after the scan", async () => {
    const labelTime = subDays(new Date(), 15).getTime();
    const pr: PullRequest = {
      ...prDefaults,
      number: 42,
      updatedAt: labelTime,
      baseRefName: "main",
      hasStaleLabel: true,
      staleLabelAppliedAt: labelTime,
    };
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield pr;
    });
    mockedReadOpenPullRequest.mockResolvedValue({
      ...pr,
      updatedAt: Date.now(),
    });
    const request = jest.fn();
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
    });
    expect(request).not.toHaveBeenCalled();
  });

  test.each([
    { mode: "in the merge queue", isInMergeQueue: true, isDryRun: false },
    { mode: "in dry run", isInMergeQueue: false, isDryRun: true },
  ])("does not close an expired PR $mode", async ({
    isInMergeQueue,
    isDryRun,
  }) => {
    const labelTime = subDays(new Date(), 15).getTime();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime,
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
        isInMergeQueue,
      };
    });
    const request = jest.fn();
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      isDryRun,
      closeStalePullRequests: true,
    });
    expect(mockedReadOpenPullRequest).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  test.each([
    { firstCloseSkipped: false, closedPullRequest: 42 },
    { firstCloseSkipped: true, closedPullRequest: 43 },
  ])("closes an expired PR before marking an older PR stale (first close skipped: $firstCloseSkipped)", async ({
    firstCloseSkipped,
    closedPullRequest,
  }) => {
    const labelTime = subDays(new Date(), 15).getTime();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 41,
        updatedAt: subDays(new Date(), 80).getTime(),
        baseRefName: "main",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
      for (const number of [42, 43]) {
        yield {
          ...prDefaults,
          number,
          updatedAt: labelTime,
          baseRefName: "main",
          hasStaleLabel: true,
          staleLabelAppliedAt: labelTime,
        };
      }
    });
    if (firstCloseSkipped)
      mockedReadOpenPullRequest.mockResolvedValueOnce(null);
    const request = jest.fn(async () => ({ data: {} }));
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 1,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({ pull_number: closedPullRequest }),
    );
    expect(mockedReadOpenPullRequest).toHaveBeenCalledTimes(
      firstCloseSkipped ? 2 : 1,
    );
  });

  test("does not count a skipped label change toward the PR limit", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      for (const number of [42, 43]) {
        yield {
          ...prDefaults,
          number,
          updatedAt: subDays(new Date(), 80).getTime(),
          baseRefName: "main",
          hasStaleLabel: false,
          staleLabelAppliedAt: null,
        };
      }
    });
    mockedReadOpenPullRequest.mockResolvedValueOnce(null);
    const request = jest.fn(async () => ({ data: {} }));
    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 1,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
      expect.objectContaining({ issue_number: 43 }),
    );
  });

  test("continues closing PRs when a branch changes during deletion", async () => {
    const labelTime = subDays(new Date(), 15).getTime();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      for (const number of [41, 42]) {
        yield {
          ...prDefaults,
          number,
          updatedAt: labelTime,
          baseRefName: "main",
          hasStaleLabel: true,
          staleLabelAppliedAt: labelTime,
          headBranch: number === 41 ? { name: "feature", oid: "sha-1" } : null,
        };
      }
    });
    mockedGetDeletableBranchRepositoryId
      .mockResolvedValueOnce("repo-id")
      .mockResolvedValueOnce(null);
    const request = jest.fn(async () => ({ data: {} }));
    const graphql = jest.fn(async () => {
      throw new Error("Reference no longer points to the expected commit");
    });
    await removeStaleBranches({ request, graphql } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 2,
    });
    expect(graphql).toHaveBeenCalledTimes(1);
    expect(mockedGetDeletableBranchRepositoryId).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenNthCalledWith(
      2,
      "PATCH /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({ pull_number: 42 }),
    );
  });

  test.each([
    { status: 429 },
    { name: "GraphqlResponseError", headers: { "retry-after": "0" } },
  ])("checks branch safety again after a secondary rate limit (%j)", async (errorFields) => {
    const labelTime = subDays(new Date(), 15).getTime();
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: labelTime,
        baseRefName: "main",
        hasStaleLabel: true,
        staleLabelAppliedAt: labelTime,
        headBranch: { name: "feature", oid: "sha-1" },
      };
    });
    mockedGetDeletableBranchRepositoryId
      .mockResolvedValueOnce("repo-id")
      .mockResolvedValueOnce(null);
    const request = jest.fn(async () => ({ data: {} }));
    const graphql = jest.fn(async () => {
      throw Object.assign(new Error("secondary rate limit"), errorFields);
    });
    await removeStaleBranches({ request, graphql } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      secondaryRateLimitRetries: 1,
      secondaryRateLimitRetryMs: 0,
    });
    expect(mockedGetDeletableBranchRepositoryId).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(1);
    expect(graphql).toHaveBeenCalledTimes(1);
  });

  test("does not mutate pull requests when their operations limit is zero", async () => {
    mockedReadBranches.mockImplementation(async function* () {});
    mockedReadOpenPullRequests.mockImplementation(async function* () {
      yield {
        ...prDefaults,
        number: 42,
        updatedAt: Date.now() - 120 * 24 * 60 * 60 * 1000,
        baseRefName: "release/legacy",
        hasStaleLabel: false,
        staleLabelAppliedAt: null,
      };
    });

    const request = jest.fn(async () => ({ data: {} }));

    await removeStaleBranches({ request } as unknown as Octokit, {
      ...params(),
      closeStalePullRequests: true,
      pullRequestOperationsPerRun: 0,
    });

    expect(request).not.toHaveBeenCalled();
  });
});
