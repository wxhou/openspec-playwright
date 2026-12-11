/**
 * Arguments for the post-self-update re-exec. `--no-cli` avoids updating the
 * just-updated CLI again; the user's other flags are forwarded so the
 * restarted process honors them too.
 */
export function buildReExecArgs(options: {
  skill?: boolean;
  lang?: string;
}): string[] {
  const args = ["update", "--no-cli"];
  if (options.skill === false) args.push("--no-skill");
  if (options.lang) args.push("--lang", options.lang);
  return args;
}
