import type { Octokit } from "@octokit/core";
import { getDeletableBranchRepositoryId } from "./readBranches";

const branch = { name: "feature/one", oid: "sha-1" };
const ref = {
  refUpdateRule: null,
  rules: { nodes: [], pageInfo: { hasNextPage: false } },
  associatedPullRequests: { totalCount: 0 },
  target: { oid: branch.oid, author: { user: { login: "octocat" } } },
};
const repository = {
  id: "repo-id",
  defaultBranchRef: { name: "main" },
  pullRequests: { totalCount: 0 },
  ref,
};

test.each([
  { scenario: "unchanged and unused", data: repository, canDelete: true },
  {
    scenario: "default",
    data: { ...repository, defaultBranchRef: { name: branch.name } },
    canDelete: false,
  },
  { scenario: "missing", data: { ...repository, ref: null }, canDelete: false },
  {
    scenario: "missing target",
    data: { ...repository, ref: { ...ref, target: null } },
    canDelete: false,
  },
  {
    scenario: "missing rules",
    data: { ...repository, ref: { ...ref, rules: null } },
    canDelete: false,
  },
  {
    scenario: "missing rules list",
    data: {
      ...repository,
      ref: { ...ref, rules: { ...ref.rules, nodes: null } },
    },
    canDelete: false,
  },
  {
    scenario: "missing rule in list",
    data: {
      ...repository,
      ref: { ...ref, rules: { ...ref.rules, nodes: [null] } },
    },
    canDelete: false,
  },
  {
    scenario: "open PR target",
    data: { ...repository, pullRequests: { totalCount: 1 } },
    canDelete: false,
  },
  {
    scenario: "shared source",
    data: {
      ...repository,
      ref: { ...ref, associatedPullRequests: { totalCount: 1 } },
    },
    canDelete: false,
  },
  {
    scenario: "new commits",
    data: {
      ...repository,
      ref: { ...ref, target: { ...ref.target, oid: "sha-2" } },
    },
    canDelete: false,
  },
  {
    scenario: "branch protection",
    data: {
      ...repository,
      ref: { ...ref, refUpdateRule: { allowsDeletions: true } },
    },
    canDelete: false,
  },
  {
    scenario: "deletion ruleset",
    data: {
      ...repository,
      ref: { ...ref, rules: { ...ref.rules, nodes: [{ type: "DELETION" }] } },
    },
    canDelete: false,
  },
  {
    scenario: "lock ruleset",
    data: {
      ...repository,
      ref: {
        ...ref,
        rules: { ...ref.rules, nodes: [{ type: "LOCK_BRANCH" }] },
      },
    },
    canDelete: false,
  },
  {
    scenario: "rules not fully checked",
    data: {
      ...repository,
      ref: { ...ref, rules: { ...ref.rules, pageInfo: { hasNextPage: true } } },
    },
    canDelete: false,
  },
  {
    scenario: "unknown author",
    data: {
      ...repository,
      ref: { ...ref, target: { oid: branch.oid, author: { user: null } } },
    },
    canDelete: false,
  },
])("checks whether a branch can be deleted ($scenario)", async ({
  data,
  canDelete,
}) => {
  const graphql = jest.fn(async () => ({ repository: data }));
  await expect(
    getDeletableBranchRepositoryId(
      { graphql } as unknown as Octokit,
      {},
      { owner: "github", repo: "octocat" },
      branch,
      {
        exemptProtectedBranches: true,
        ignoreUnknownAuthors: false,
        protectedAuthorsRegex: null,
      },
    ),
  ).resolves.toBe(canDelete ? repository.id : null);
  expect(graphql).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      name: branch.name,
      ref: `refs/heads/${branch.name}`,
    }),
  );
});
