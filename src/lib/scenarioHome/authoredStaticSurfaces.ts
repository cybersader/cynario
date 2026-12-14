/** Keep the unconditional part of an authored page. This is not evaluation: neither arm of a
 * condition is selected. Work across H/V boundaries, without reparsing the deck or its notes.
 * Only unambiguous controls and scalar placeholders are handled. Fail closed otherwise. */
export function authoredStaticSurfaces(
  sources: readonly string[]
): { body: string; varies: boolean }[] | null {
  const branches: boolean[] = [];
  const result = [];
  for (const source of sources) {
    if (source.length > 262144) return null;
    let body = '',
      varies = branches.length > 0,
      i = 0;
    const open = /\{[%{]/g;
    for (let match = open.exec(source); match; match = open.exec(source)) {
      const start = match.index,
        liquid = match[0] === '{%';
      const end = source.indexOf(liquid ? '%}' : '}}', start + 2);
      if (end < 0) return null;
      if (!branches.length) body += source.slice(i, start);
      const token = source.slice(start + 2, end).trim();
      if (liquid && /^if\s+\$?[A-Za-z_][\w.]*$/.test(token)) branches.push(false);
      else if (liquid && token === 'else' && branches.length && !branches.at(-1))
        branches[branches.length - 1] = true;
      else if (liquid && (token === 'endif' || token === '/if') && branches.length) branches.pop();
      else if ((liquid ? /^\$[A-Za-z_][\w.]*$/ : /^[A-Za-z_][\w.]*$/).test(token)) {
        if (!branches.length) body += '[run value]';
      } else return null;
      varies = true;
      i = end + 2;
      open.lastIndex = i;
    }
    if (!branches.length) body += source.slice(i);
    result.push({ body, varies });
  }
  return branches.length ? null : result;
}
