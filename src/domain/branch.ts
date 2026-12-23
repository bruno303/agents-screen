// `defaultRef` comes from RepoRefs and may be a remote ref such as "origin/main";
// the local branch of the same name is just as precious.
export function localBranchName(remoteRef: string): string {
  const slash = remoteRef.indexOf('/');
  return slash === -1 ? remoteRef : remoteRef.slice(slash + 1);
}

export function isDefaultBranch(branch: string, defaultRef: string | undefined, remoteBranches: readonly string[]): boolean {
  if (defaultRef === undefined) return false;
  if (branch === defaultRef) return true;
  // Only strip the remote name when the ref really is a remote one: a local "feat/x" has a slash too.
  if (!remoteBranches.includes(defaultRef)) return false;
  return branch === localBranchName(defaultRef);
}
