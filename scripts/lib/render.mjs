// Tiny template renderer: {{a.b}}, {{json a}}, {{#each l as x}}, {{#if a}}{{else}}{{/if}}, {{@index}}, {{@last}}.
const TAG = /\{\{\s*(.*?)\s*\}\}/gs;
const fail = (msg, line) => { throw new Error(`${msg} at line ${line}`); };

function parse(src) {
  const root = { kids: [] };
  const stack = [root];
  let pos = 0;
  for (const m of src.matchAll(TAG)) {
    const line = src.slice(0, m.index).split('\n').length;
    const top = stack.at(-1);
    if (m.index > pos) top.kids.push(src.slice(pos, m.index));
    pos = m.index + m[0].length;
    const t = m[1];
    if (t.startsWith('#if ')) {
      const node = { type: 'if', expr: t.slice(4).trim(), yes: [], no: [], line };
      node.kids = node.yes;
      top.kids.push(node);
      stack.push(node);
    } else if (t.startsWith('#each ')) {
      const g = t.slice(6).match(/^(\S+)\s+as\s+(\S+)$/)?.slice(1) ?? fail('bad #each', line);
      const node = { type: 'each', expr: g[0], as: g[1], kids: [], line };
      top.kids.push(node);
      stack.push(node);
    } else if (t === 'else') {
      if (top.type !== 'if') fail('unexpected else', line);
      top.kids = top.no;
    } else if (t === '/each' || t === '/if') {
      if (top.type !== t.slice(1)) fail(`unexpected ${t}`, line);
      stack.pop();
    } else {
      top.kids.push({ type: 'var', expr: t, line });
    }
  }
  if (stack.length > 1) fail(`unclosed ${stack.at(-1).type}`, stack.at(-1).line);
  root.kids.push(src.slice(pos));
  return root.kids;
}

function lookup(path, scope, line) {
  let v = scope;
  for (const k of path.split('.')) {
    if (v == null || !Object.hasOwn(Object(v), k)) fail(`unknown variable ${path}`, line);
    v = v[k];
  }
  return v;
}

const truthy = (v) => Array.isArray(v) ? v.length > 0 : Boolean(v);

function run(nodes, scope) {
  return nodes.map((n) => {
    if (typeof n === 'string') return n;
    if (n.type === 'var') {
      if (n.expr.startsWith('json ')) return JSON.stringify(lookup(n.expr.slice(5).trim(), scope, n.line), null, 2);
      return String(lookup(n.expr, scope, n.line) ?? '');
    }
    if (n.type === 'if') return run(truthy(lookup(n.expr, scope, n.line)) ? n.yes : n.no, scope);
    const list = lookup(n.expr, scope, n.line);
    if (!Array.isArray(list)) fail(`#each ${n.expr} is not a list`, n.line);
    return list.map((item, i) =>
      run(n.kids, { ...scope, [n.as]: item, '@index': i, '@last': i === list.length - 1 })).join('');
  }).join('');
}

export function render(template, ctx) {
  return run(parse(template), ctx);
}
