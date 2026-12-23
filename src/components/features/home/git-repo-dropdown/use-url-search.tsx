import { useState, useEffect } from "react";
import { Provider } from "#/types/settings";
import { GitRepository } from "#/types/git";
import GitService from "#/api/git-service/git-service.api";
import { repositoryFromUrl } from "#/utils/parse-git-remote-url";

const DEFAULT_BRANCH_NAMES = ["main", "master"];

/**
 * The repositories a pasted URL (or a bare owner/name) stands for. The search only covers
 * repositories the user is a member of, so anything else (a public
 * repository of someone else) is looked up by name: listing its branches
 * succeeds only when it exists and the connection can read it.
 */
async function findRepository(
  fullName: string,
  provider: Provider,
): Promise<GitRepository[]> {
  const { items } = await GitService.searchGitRepositories(
    fullName,
    provider,
    3,
  );
  const exact = items.find(
    (repo) => repo.full_name.toLowerCase() === fullName.toLowerCase(),
  );
  if (exact) return [exact];

  const branches = await GitService.getRepositoryBranches(fullName, provider);
  if (branches.items.length === 0) return items;
  const branchNames = branches.items.map((branch) => branch.name);
  return [
    {
      id: fullName,
      full_name: fullName,
      git_provider: provider,
      // The branch list does not say; never claim a repository is public.
      is_public: false,
      main_branch: DEFAULT_BRANCH_NAMES.find((name) =>
        branchNames.includes(name),
      ),
    },
  ];
}

export function useUrlSearch(
  inputValue: string,
  provider: Provider | null | undefined,
) {
  const [urlSearchResults, setUrlSearchResults] = useState<GitRepository[]>([]);
  const [isUrlSearchLoading, setIsUrlSearchLoading] = useState(false);

  // Guard against null/undefined provider to prevent sending
  // requests via the cloud proxy before providers have loaded
  const repository = provider ? repositoryFromUrl(inputValue, provider) : null;

  useEffect(() => {
    setUrlSearchResults([]);
    if (!provider || !repository) {
      setIsUrlSearchLoading(false);
      return undefined;
    }

    // An answer that arrives after the input changed belongs to another URL.
    let isCurrent = true;
    setIsUrlSearchLoading(true);
    findRepository(repository, provider)
      .catch(() => [])
      .then((repositories) => {
        if (!isCurrent) return;
        setUrlSearchResults(repositories);
        setIsUrlSearchLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [repository, provider]);

  return { urlSearchResults, isUrlSearchLoading };
}
