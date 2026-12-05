/**
 * Parser for the subset of Winter that transform definitions use (Glare's language reference, and the survey of
 * what the installed libraries actually contain): `let .. in`, `if`, calls, `a.f`, arithmetic, comparisons,
 * `&& || !`, unary minus, `#` comments, integer and `digits.digits` literals.
 */

export type Expr =
  | { k: 'num'; int: boolean; value: number; text: string }
  | { k: 'var'; name: string }
  | { k: 'call'; name: string; args: Expr[] }
  | { k: 'un'; op: '-' | '!'; a: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'let'; binds: { name: string; value: Expr }[]; body: Expr }
  | { k: 'if'; c: Expr; a: Expr; b: Expr };

export class WinterError extends Error {}

interface Tok { t: 'num' | 'id' | 'op' | 'eof'; s: string; pos: number }

const KEYWORDS = new Set(['let', 'in', 'if', 'then', 'else']);

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch >= '0' && ch <= '9') {
      let j = i;
      while (j < n && src[j] >= '0' && src[j] <= '9') j++;
      if (src[j] === '.' && src[j + 1] >= '0' && src[j + 1] <= '9') { j++; while (j < n && src[j] >= '0' && src[j] <= '9') j++; }
      out.push({ t: 'num', s: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: 'id', s: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||') { out.push({ t: 'op', s: two, pos: i }); i += 2; continue; }
    if ('+-*/<>!=(),.'.includes(ch)) { out.push({ t: 'op', s: ch, pos: i }); i++; continue; }
    throw new WinterError(`unexpected character "${ch}" at ${i}`);
  }
  out.push({ t: 'eof', s: '', pos: n });
  return out;
}

export function parseWinter(src: string): Expr {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (s: string) => toks[p].t === 'op' && toks[p].s === s;
  const isKw = (s: string) => toks[p].t === 'id' && toks[p].s === s;
  const eat = (s: string) => { if (toks[p].s !== s || toks[p].t === 'num') throw new WinterError(`expected "${s}" but found "${toks[p].s || 'end'}" at ${toks[p].pos}`); p++; };

  const expr = (): Expr => or();
  const or = (): Expr => { let a = and(); while (isOp('||')) { p++; a = { k: 'bin', op: '||', a, b: and() }; } return a; };
  const and = (): Expr => { let a = cmp(); while (isOp('&&')) { p++; a = { k: 'bin', op: '&&', a, b: cmp() }; } return a; };
  const cmp = (): Expr => {
    let a = add();
    while (toks[p].t === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(toks[p].s)) { const op = toks[p++].s; a = { k: 'bin', op, a, b: add() }; }
    return a;
  };
  const add = (): Expr => { let a = mul(); while (isOp('+') || isOp('-')) { const op = toks[p++].s; a = { k: 'bin', op, a, b: mul() }; } return a; };
  const mul = (): Expr => { let a = unary(); while (isOp('*') || isOp('/')) { const op = toks[p++].s; a = { k: 'bin', op, a, b: unary() }; } return a; };
  const unary = (): Expr => {
    if (isOp('-')) { p++; return { k: 'un', op: '-', a: unary() }; }
    if (isOp('!')) { p++; return { k: 'un', op: '!', a: unary() }; }
    return postfix();
  };
  const postfix = (): Expr => {
    let a = primary();
    while (isOp('.')) {
      p++;
      const t = toks[p++];
      if (t.t !== 'id') throw new WinterError(`expected a name after "." at ${t.pos}`);
      a = { k: 'call', name: t.s, args: [a] };
    }
    return a;
  };
  const primary = (): Expr => {
    const t = peek();
    if (t.t === 'num') { p++; return { k: 'num', int: !t.s.includes('.'), value: Number(t.s), text: t.s }; }
    if (t.t === 'op' && t.s === '(') { p++; const e = expr(); eat(')'); return e; }
    if (t.t === 'id') {
      if (t.s === 'let') {
        p++;
        const binds: { name: string; value: Expr }[] = [];
        while (!isKw('in')) {
          const nm = toks[p++];
          if (nm.t !== 'id' || KEYWORDS.has(nm.s)) throw new WinterError(`expected a binding name at ${nm.pos}`);
          eat('=');
          binds.push({ name: nm.s, value: expr() });
        }
        p++;
        return { k: 'let', binds, body: expr() };
      }
      if (t.s === 'if') {
        p++;
        // The function form if(c, a, b): an opening parenthesis whose matching one is preceded by two commas at depth 1.
        if (isOp('(')) {
          let depth = 0;
          let commas = 0;
          for (let q = p; q < toks.length; q++) {
            const s = toks[q];
            if (s.t === 'op' && s.s === '(') depth++;
            else if (s.t === 'op' && s.s === ')') { depth--; if (depth === 0) break; } else if (s.t === 'op' && s.s === ',' && depth === 1) commas++;
          }
          if (commas === 2) {
            p++;
            const c = expr(); eat(',');
            const a = expr(); eat(',');
            const b = expr(); eat(')');
            return { k: 'if', c, a, b };
          }
        }
        const c = expr();
        if (isKw('then')) p++;
        const a = expr();
        if (!isKw('else')) throw new WinterError(`expected "else" at ${toks[p].pos}`);
        p++;
        return { k: 'if', c, a, b: expr() };
      }
      if (KEYWORDS.has(t.s)) throw new WinterError(`unexpected "${t.s}" at ${t.pos}`);
      p++;
      if (isOp('(')) {
        p++;
        const args: Expr[] = [];
        if (!isOp(')')) { args.push(expr()); while (isOp(',')) { p++; args.push(expr()); } }
        eat(')');
        return { k: 'call', name: t.s, args };
      }
      return { k: 'var', name: t.s };
    }
    throw new WinterError(`unexpected "${t.s || 'end of source'}" at ${t.pos}`);
  };

  const e = expr();
  if (toks[p].t !== 'eof') throw new WinterError(`unexpected "${toks[p].s}" at ${toks[p].pos}`);
  return e;
}

/** Every variable name an expression reads that it does not bind itself. */
export function freeVars(e: Expr, bound: Set<string> = new Set(), out: Set<string> = new Set()): Set<string> {
  switch (e.k) {
    case 'num': break;
    case 'var': if (!bound.has(e.name)) out.add(e.name); break;
    case 'call': e.args.forEach((a) => freeVars(a, bound, out)); break;
    case 'un': freeVars(e.a, bound, out); break;
    case 'bin': freeVars(e.a, bound, out); freeVars(e.b, bound, out); break;
    case 'if': freeVars(e.c, bound, out); freeVars(e.a, bound, out); freeVars(e.b, bound, out); break;
    case 'let': {
      const b = new Set(bound);
      for (const x of e.binds) { freeVars(x.value, b, out); b.add(x.name); }
      freeVars(e.body, b, out);
      break;
    }
  }
  return out;
}
