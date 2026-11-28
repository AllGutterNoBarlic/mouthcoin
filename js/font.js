// Tiny 3x5 bitmap font so text stays crisp on the low-res game canvas.
const Font = (() => {
  'use strict';
  const RAW = {
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110',
    E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
    I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
    M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100',
    Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
    U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
    Y: '101101010010010', Z: '111001010100111',
    0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
    4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010',
    8: '111101111101111', 9: '111101111001110',
    '$': '011110010011110', '!': '010010010000010', '?': '110001010000010', '.': '000000000000010',
    ',': '000000000010100', ':': '000010000010000', '-': '000000111000000', '+': '000010111010000',
    "'": '010010000000000', '/': '001001010100100', '%': '101001010100101', '(': '010100100100010',
    ')': '010001001001010', '<': '001010100010001', '>': '100010001010100', '#': '101111101111101',
    '_': '000000000000111', '=': '000111000111000', '*': '000101010101000',
  };
  // Pre-merge each glyph into horizontal runs: [col, row, length]
  const G = {};
  for (const ch in RAW) {
    const runs = [], s = RAW[ch];
    for (let r = 0; r < 5; r++) {
      let c = 0;
      while (c < 3) {
        if (s[r * 3 + c] === '1') {
          let n = 1;
          while (c + n < 3 && s[r * 3 + c + n] === '1') n++;
          runs.push([c, r, n]);
          c += n;
        } else c++;
      }
    }
    G[ch] = runs;
  }
  // A dollar sign needs more than 5 rows to read: an S with a stroke poking out both ends.
  G.$ = G.S.concat([[1, -1, 1], [1, 5, 1]]);

  function width(str, scale) { return String(str).length * 4 * (scale || 1) - (scale || 1); }

  function pass(ctx, str, x, y, s) {
    for (let i = 0; i < str.length; i++) {
      const runs = G[str[i]];
      if (runs) for (let k = 0; k < runs.length; k++) ctx.fillRect(x + (i * 4 + runs[k][0]) * s, y + runs[k][1] * s, runs[k][2] * s, s);
    }
  }

  // align: 0 left, 1 center, 2 right. shadow: optional colour for a chunky drop shadow.
  function draw(ctx, str, x, y, color, scale, align, shadow) {
    str = String(str).toUpperCase();
    const s = scale || 1;
    const w = str.length * 4 * s - s;
    if (align === 1) x -= w / 2; else if (align === 2) x -= w;
    x = Math.round(x); y = Math.round(y);
    if (shadow) {
      ctx.fillStyle = shadow;
      pass(ctx, str, x + s, y, s); pass(ctx, str, x, y + s, s); pass(ctx, str, x + s, y + s, s);
    }
    ctx.fillStyle = color;
    pass(ctx, str, x, y, s);
  }

  return { draw, width };
})();
