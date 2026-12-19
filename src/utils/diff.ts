export interface DiffLine {
  file: string;
  /** Line number in the new file (or old file for deletions). */
  line: number;
  kind: 'add' | 'del' | 'ctx';
  text: string;
}

/** Parses a unified diff into addressable lines. Unknown / malformed input yields an empty array. */
export function parseUnifiedDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  if (!diff.trim()) return out;
  let file = 'unknown';
  let newLine = 0;
  let oldLine = 0;
  let inHunk = false;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git')) {
      const m = raw.match(/ b\/(.+)$/);
      file = m ? m[1] : file;
      inHunk = false;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const m = raw.match(/^\+\+\+ b\/(.+)$/);
      if (m) file = m[1];
      continue;
    }
    if (raw.startsWith('--- ')) continue;
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith('+')) {
      out.push({ file, line: newLine++, kind: 'add', text: raw.slice(1) });
    } else if (raw.startsWith('-')) {
      out.push({ file, line: oldLine++, kind: 'del', text: raw.slice(1) });
    } else if (raw.startsWith(' ')) {
      out.push({ file, line: newLine, kind: 'ctx', text: raw.slice(1) });
      newLine++;
      oldLine++;
    }
  }
  return out;
}

/** Compiles regex sources case-insensitively. Invalid sources are matched literally instead of throwing. */
export function compilePatterns(patterns: string[]): { source: string; re: RegExp }[] {
  return patterns.map((source) => {
    try {
      return { source, re: new RegExp(source, 'i') };
    } catch {
      return { source, re: new RegExp(source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') };
    }
  });
}

export function matchPattern(text: string, compiled: { source: string; re: RegExp }[]): string | null {
  for (const c of compiled) if (c.re.test(text)) return c.source;
  return null;
}
