// pnpm lets a dependency be installed under another name with an alias,
// e.g. "alias": "workspace:pkg-a@*". Returns the aliased package name and
// the range that follows it, or undefined when the range is not an alias.
const workspaceAliasRegex = /^workspace:((?:@[^/@]+\/)?[^./@][^/@]*)@(.+)$/;

export function parseWorkspaceAlias(
  range: string,
): { name: string; range: string } | undefined {
  const match = workspaceAliasRegex.exec(range);
  if (!match) return undefined;
  return { name: match[1], range: match[2] };
}
