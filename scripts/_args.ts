export function args() {
  const flags: Record<string, string> = {};
  const pos: string[] = [];
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith("--")) {
      const k = a[i].slice(2);
      const next = a[i + 1];
      flags[k] = next && !next.startsWith("--") ? a[++i] : "true";
    } else pos.push(a[i]);
  }
  return { flags, pos };
}
