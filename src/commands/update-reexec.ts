/**
 * Arguments for the post-self-update re-exec. `--no-cli` avoids updating the
 * just-updated CLI again; the user's other flags are forwarded so the
 * restarted process honors them too.
 */
export function buildReExecArgs(options: {
  mcp?: boolean;
  skill?: boolean;
  lang?: string;
}): string[] {
  const args = ["update", "--no-cli"];
  if (options.mcp === true) args.push("--mcp");
  // Forward the alias too: without it the restarted process sees `undefined`
  // and prints the opt-in status lines, breaking `--no-mcp`'s silent contract.
  else if (options.mcp === false) args.push("--no-mcp");
  if (options.skill === false) args.push("--no-skill");
  if (options.lang) args.push("--lang", options.lang);
  return args;
}
