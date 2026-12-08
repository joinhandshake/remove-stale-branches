import type { Octokit } from "@octokit/core";
import type { Branch, Repo } from "./types";

const GRAPHQL_QUERY = `query ($repo: String!, $owner: String!, $after: String) {
  repository(name: $repo, owner: $owner) {
    id
    refs(
      refPrefix: "refs/heads/",
      first: 10,
      after: $after,
    ) {
      edges {
        node {
          name
          associatedPullRequests(first: 100, states: OPEN) {
            totalCount
            nodes {
              number
            }
          }
          prefix
          ... on Ref {
            refUpdateRule {
              allowsDeletions
            }
          }
          target {
          ... on Commit {
              oid
              authoredDate
              author {
                email
                user {
                  login
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}`;
const GRAPHQL_QUERY_WITH_ORG = `query ($repo: String!, $owner: String!, $organization: String!, $after: String) {
  repository(name: $repo, owner: $owner) {
    id
    refs(
      refPrefix: "refs/heads/",
      first: 10,
      after: $after,
    ) {
      edges {
        node {
          name
          associatedPullRequests(first: 100, states: OPEN) {
            totalCount
            nodes {
              number
            }
          }
          prefix
          ... on Ref {
            refUpdateRule {
              allowsDeletions
            }
          }
          target {
          ... on Commit {
              oid
              authoredDate
              author {
                email
                user {
                  login
                  organization(login: $organization) {
                    id
                  }
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}`;

type PageInfo = {
  endCursor: string | null;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
};

type Page<N, E> = {
  edges: E[];
  nodes: N[];
  pageInfo: PageInfo;
  totalCount: number;
};

type GitObjectID = string;

type Blob = Record<string, never>;
type Tag = Record<string, never>;
type Tree = Record<string, never>;

type ISOTimeStamp = string;

type Organization = {
  id: unknown;
};

type User = {
  email: string;
  login: string;
  organization: Organization | null;
};

type GitActor = {
  email: string | null;
  name: string | null;
  user: User | null;
};

type Commit = {
  author: GitActor | null;
};

type GitOject = {
  id: unknown;
  authoredDate: ISOTimeStamp;
  oid: GitObjectID;
} & (Commit | Blob | Tag | Tree);

type Ref = {
  id: unknown;
  name: string;
  associatedPullRequests: {
    totalCount: number;
    nodes: Array<{
      number: number;
    }>;
  };
  prefix: string;
  refUpdateRule: unknown | null;
  target: GitOject | null;
};

type RefEdge = {
  cursor: string;
  node: Ref;
};

type RefConnection = Page<Ref, RefEdge>;

type Repository = {
  refs: RefConnection;
};

const BRANCH_DELETE_CHECK = `query (
  $repo: String!, $owner: String!, $ref: String!, $name: String!,
  $organization: String!, $checkOrganization: Boolean!
) {
  repository(name: $repo, owner: $owner) {
    id
    defaultBranchRef { name }
    pullRequests(first: 1, states: OPEN, baseRefName: $name) { totalCount }
    ref(qualifiedName: $ref) {
      refUpdateRule { allowsDeletions }
      rules(first: 100) {
        nodes { type }
        pageInfo { hasNextPage }
      }
      associatedPullRequests(first: 1, states: OPEN) { totalCount }
      target {
        oid
        ... on Commit {
          author {
            user {
              login
              organization(login: $organization) @include(if: $checkOrganization) { id }
            }
          }
        }
      }
    }
  }
}`;

export async function getDeletableBranchRepositoryId(
  octokit: Octokit,
  headers: Record<string, string>,
  repo: Repo,
  branch: { name: string; oid: string },
  options: {
    exemptProtectedBranches: boolean;
    ignoreUnknownAuthors: boolean;
    protectedAuthorsRegex: RegExp | null;
    protectedOrganizationName?: string;
  },
): Promise<string | null> {
  const { repository } = await octokit.graphql<{
    repository: {
      id: string;
      defaultBranchRef: { name: string } | null;
      pullRequests: { totalCount: number };
      ref: {
        refUpdateRule: { allowsDeletions: boolean } | null;
        rules: {
          nodes: ({ type: string } | null)[] | null;
          pageInfo: { hasNextPage: boolean };
        } | null;
        associatedPullRequests: { totalCount: number };
        target: { oid: string; author?: { user: User | null } | null } | null;
      } | null;
    };
  }>(BRANCH_DELETE_CHECK, {
    ...repo,
    headers,
    name: branch.name,
    ref: `refs/heads/${branch.name}`,
    organization: options.protectedOrganizationName ?? "",
    checkOrganization: Boolean(options.protectedOrganizationName),
  });
  const { defaultBranchRef, pullRequests, ref } = repository;
  if (
    !defaultBranchRef ||
    defaultBranchRef.name === branch.name ||
    !ref ||
    ref.target?.oid !== branch.oid ||
    pullRequests.totalCount !== 0 ||
    ref.associatedPullRequests.totalCount !== 0 ||
    (ref.refUpdateRule &&
      (options.exemptProtectedBranches ||
        !ref.refUpdateRule.allowsDeletions)) ||
    !ref.rules?.nodes ||
    ref.rules.pageInfo.hasNextPage ||
    ref.rules.nodes.some(
      (rule) =>
        !rule || rule.type === "DELETION" || rule.type === "LOCK_BRANCH",
    )
  ) {
    return null;
  }
  const author = ref.target.author?.user;
  return (author?.login || options.ignoreUnknownAuthors) &&
    !author?.organization &&
    !(author?.login && options.protectedAuthorsRegex?.test(author.login))
    ? repository.id
    : null;
}

export async function* readBranches(
  octokit: Octokit,
  headers: { [key: string]: string },
  repo: Repo,
  organization?: string,
): AsyncGenerator<Branch> {
  let pagination: PageInfo = {
    hasNextPage: true,
    endCursor: null,
    hasPreviousPage: false,
    startCursor: null,
  };

  while (pagination.hasNextPage) {
    const params = {
      ...repo,
      after: pagination.endCursor,
      headers,
      organization,
    };

    const {
      repository: {
        refs: { edges, pageInfo },
      },
    } = await octokit.graphql<{ repository: Repository }>(
      organization ? GRAPHQL_QUERY_WITH_ORG : GRAPHQL_QUERY,
      params,
    );

    for (let i = 0; i < edges.length; ++i) {
      const ref = edges[i];
      const { name, prefix, refUpdateRule, associatedPullRequests } = ref.node;

      const target = ref.node.target as (GitOject & Commit) | null;
      if (!target) continue;
      const { oid, authoredDate, author } = target;

      let branchAuthor: Branch["author"] = null;
      if (author) {
        branchAuthor = {
          username: author.user?.login ?? null,
          email: author.email,
          belongsToOrganization: Boolean(author.user?.organization?.id),
        };
      }

      yield {
        date: Date.parse(authoredDate),
        branchName: name,
        prefix,
        commitId: oid,
        author: branchAuthor,
        isProtected: refUpdateRule !== null,
        openPullRequestNumbers: associatedPullRequests.nodes.map(
          ({ number }) => number,
        ),
        hasMoreOpenPullRequests:
          associatedPullRequests.totalCount >
          associatedPullRequests.nodes.length,
      };
    }
    pagination = pageInfo;
  }
}
