// Safe BODMAS calculator. No eval: a small tokenizer + recursive-descent parser.
//
// Supports:  + - × ÷ (also * / x)   ^ powers   ( ) brackets   % (postfix percent)
//            unary minus, implicit multiplication like 2(3+4), commas in numbers.
// Precedence: Brackets → Orders (^, right-assoc) → Division/Multiplication → Addition/Subtraction.

const OPS = {
  '+': '+', '-': '-', '−': '-', '–': '-',
  '*': '*', '×': '*', 'x': '*', 'X': '*', '·': '*',
  '/': '/', '÷': '/',
  '^': '^', '%': '%', '(': '(', ')': ')',
};

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let seenDot = false;
      while (j < src.length && /[0-9.,]/.test(src[j])) {
        if (src[j] === '.') {
          if (seenDot) throw new CalcError('Too many decimal points');
          seenDot = true;
        }
        j++;
      }
      const raw = src.slice(i, j).replace(/,/g, '');
      if (raw === '.' || raw === '') throw new CalcError('Incomplete number');
      tokens.push({ t: 'num', v: parseFloat(raw) });
      i = j;
      continue;
    }
    if (OPS[ch]) { tokens.push({ t: 'op', v: OPS[ch] }); i++; continue; }
    throw new CalcError(`Unexpected “${ch}”`);
  }
  return tokens;
}

export class CalcError extends Error {}

export function evaluate(src) {
  const input = String(src ?? '').trim();
  if (!input) throw new CalcError('Empty');
  if (input.length > 200) throw new CalcError('Too long');
  const tokens = tokenize(input);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;
  const eat = (v) => { if (isOp(v)) { pos++; return true; } return false; };

  function expr() {
    let left = term();
    for (;;) {
      if (eat('+')) left = left + term();
      else if (eat('-')) left = left - term();
      else return left;
    }
  }
  function term() {
    let left = unary();
    for (;;) {
      if (eat('*')) left = left * unary();
      else if (eat('/')) {
        const right = unary();
        if (right === 0) throw new CalcError("Can't divide by zero");
        left = left / right;
      } else if (peek() && (peek().t === 'num' || isOp('('))) {
        left = left * unary(); // implicit multiplication: 2(3)  (2)(3)
      } else return left;
    }
  }
  function unary() {
    if (eat('-')) return -unary();
    if (eat('+')) return unary();
    return power();
  }
  function power() {
    const base = postfix();
    if (eat('^')) return Math.pow(base, unary()); // right-associative
    return base;
  }
  function postfix() {
    let v = primary();
    while (eat('%')) v = v / 100;
    return v;
  }
  function primary() {
    const tok = peek();
    if (!tok) throw new CalcError('Incomplete sum');
    if (tok.t === 'num') { pos++; return tok.v; }
    if (eat('(')) {
      const v = expr();
      if (!eat(')')) throw new CalcError('Missing )');
      return v;
    }
    throw new CalcError('Incomplete sum');
  }

  const result = expr();
  if (pos < tokens.length) throw new CalcError(isOp(')') ? 'Unmatched )' : 'Check your sum');
  if (!Number.isFinite(result)) throw new CalcError('Number too big');
  return result;
}

// Evaluate and convert to integer minor units (2dp). Throws CalcError.
export function toMinor(src) {
  const v = evaluate(src);
  const minor = Math.round((v + Number.EPSILON * Math.sign(v)) * 100);
  if (Math.abs(minor) > 1e15) throw new CalcError('Number too big');
  return minor;
}

// True if the string is just a plain number (no operators worth showing as a sum).
export function isPlainNumber(src) {
  return /^\s*[0-9.,]+\s*$/.test(String(src ?? ''));
}
