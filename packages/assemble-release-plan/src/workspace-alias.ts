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

// Returns every entry in a dependency map that depends on `name`: the entry
// keyed by `name` itself, unless it is an alias to another package, and every
// entry whose range is an alias to `name`. Alias ranges are normalised to
// `workspace:<range>` so they can be handled like other workspace ranges.
export function getDependencyEntries(
  deps: Record<string, string> | undefined,
  name: string,
): { key: string; range: string; aliased: boolean }[] {
  const entries: { key: string; range: string; aliased: boolean }[] = [];
  if (!deps) return entries;
  for (const [key, range] of Object.entries(deps)) {
    const alias = parseWorkspaceAlias(range);
    if (alias) {
      if (alias.name === name) {
        entries.push({
          key,
          range: `workspace:${alias.range}`,
          aliased: true,
        });
      }
    } else if (key === name) {
      entries.push({ key, range, aliased: false });
    }
  }
  return entries;
}
