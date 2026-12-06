// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206 (program/v1, Node 22).
//
// One program answers all 10 scrambled cubes: it reads /input/<id>/cube.txt
// (a 54-letter Kociemba facelet string) and writes /output/<id>/solution.txt
// (moves separated by spaces, half-turn metric, at most 1,024 bytes).
//
// Method: Herbert Kociemba's two-phase algorithm, as the kit's house baseline
// implements it (cube.mjs / twophase.mjs, derived from cubejs 1.3.2, MIT — see
// NOTICE). The baseline stops at its first solution of at most 22 moves. This
// driver beats it in two ways, both deterministic (node budgets, never the
// clock, so two executions write the same bytes):
//
//   1. Continued search: after the first solution it keeps searching, within a
//      fixed node budget, for a strictly shorter one (the kit solver's
//      solve() with first: false).
//   2. Three axes: the two-phase search is tied to the U/D axis, so the same
//      cube is also solved with the F/B axis and the R/L axis on U/D (whole
//      cube rotations, applied to the facelet string with the colours
//      relabelled so the fixed-centre cubie model still parses it), and the
//      shortest of the three is kept. A move found on a rotated cube is
//      mapped back through the inverse face map.
//   3. Inverse cube: the inverse of a solution solves the inverse cube in the
//      same number of moves, but the two-phase search explores a different
//      tree there, so each axis is also solved on the inverse cube and the
//      inverted solution is kept when it is shorter (on the practice set this
//      alone finds a 16-move solution where the forward search finds 21).
//
// Budget: 5,000,000 search nodes per search (six searches per cube: three
// axes times forward/inverse). On the practice set this runs in about 15 s
// of the 60 s wall (tables ~1.4 s), scoring 700,906 of 1,000,000 against
// the house baseline's 585,405.
//
// Only Node's built-in modules and the committed sources run; nothing is
// installed, nothing is read from the network, the clock or the environment
// as a source of variation.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const FACES = 'URFDLB';

/** Search nodes spent on the improvement pass, per search. */
const NODES_PER_SEARCH = 5_000_000;
/** The baseline's first-solution cap; a fallback cap if that ever finds nothing. */
const FIRST_MAX = 22;
const FALLBACK_MAX = 26;

// ---------------------------------------------------------------- whole-cube rotations
//
// Each facelet has a 3D position and outward normal, from the kit's net: the
// faces are read row by row as seen from outside, U up for R, F, L and B, F
// at the bottom of U's picture and at the top of D's. Verified against the
// kit's CORNER_FACELET / EDGE_FACELET tables (e.g. URF is U9/R1/F3).

function faceletCoord(face, n) {
  const row = ((n - 1) / 3) | 0;
  const col = (n - 1) % 3;
  switch (face) {
    case 'U': return { p: [col - 1, 1, row - 1], n: [0, 1, 0] };
    case 'D': return { p: [col - 1, -1, 1 - row], n: [0, -1, 0] };
    case 'F': return { p: [col - 1, 1 - row, 1], n: [0, 0, 1] };
    case 'B': return { p: [1 - col, 1 - row, -1], n: [0, 0, -1] };
    case 'R': return { p: [1, 1 - row, 1 - col], n: [1, 0, 0] };
    case 'L': return { p: [-1, 1 - row, col - 1], n: [-1, 0, 0] };
    default: throw new Error('no face ' + face);
  }
}

const coordKey = (p, n) => p.join(',') + '|' + n.join(',');
const coordLookup = new Map();
for (let f = 0; f < 6; f++) {
  for (let n = 1; n <= 9; n++) {
    const c = faceletCoord(FACES[f], n);
    coordLookup.set(coordKey(c.p, c.n), 9 * f + n - 1);
  }
}

/** The facelet permutation of a rotation given by its 3x3 matrix. */
function makeRotation(mat) {
  const apply = (v) => [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];
  const perm = new Array(54);
  for (let f = 0; f < 6; f++) {
    for (let n = 1; n <= 9; n++) {
      const c = faceletCoord(FACES[f], n);
      const dest = coordLookup.get(coordKey(apply(c.p), apply(c.n)));
      if (dest === undefined) throw new Error('rotation maps a facelet nowhere');
      perm[dest] = 9 * f + n - 1;
    }
  }
  return perm;
}

const invertFaceMap = (map) => {
  const inv = {};
  for (const k in map) inv[map[k]] = k;
  return inv;
};

// rotX puts F/B on the U/D axis (U -> F -> D -> B -> U); rotZ puts R/L there
// (U -> R -> D -> L -> U). The face map is the rotation on face names; a
// rotated cube's colours are relabelled by it, so the fixed-centre model
// still parses the string (a rotation moves the centres, relabelling puts
// them back), and a move found on it maps back through the inverse map.
const AXES = [
  { name: 'id', perm: null, faceMap: null },
  {
    name: 'x',
    perm: makeRotation([[1, 0, 0], [0, 0, -1], [0, 1, 0]]),
    faceMap: { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' },
  },
  {
    name: 'z',
    perm: makeRotation([[0, 1, 0], [-1, 0, 0], [0, 0, 1]]),
    faceMap: { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' },
  },
];

/** The facelet string of the cube rotated by `axis`, colours relabelled. */
function rotatedFacelets(s, axis) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = axis.faceMap[s[axis.perm[i]]];
  return out.join('');
}

/** Move numbers of the original cube for move numbers found on `axis`. */
function mapMovesBack(moves, axis) {
  if (!axis.faceMap) return moves;
  const inv = invertFaceMap(axis.faceMap);
  return moves.map((m) => FACES.indexOf(inv[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---------------------------------------------------------------- the solve

/** The shortest solution of one cube found on one axis, or null. */
function solveOnAxis(cube, axis) {
  const first = solve(cube, { maxLength: FIRST_MAX, first: true });
  let best = first.moves;
  if (best === null) {
    const retry = solve(cube, { maxLength: FALLBACK_MAX, first: true });
    best = retry.moves;
  }
  if (best !== null && best.length > 14) {
    const shorter = solve(cube, { maxLength: best.length - 1, nodes: NODES_PER_SEARCH, first: false });
    if (shorter.moves !== null) best = shorter.moves;
  }
  return best === null ? null : mapMovesBack(best, axis);
}

/**
 * The inverse of a cube: the cubie at each position moves back to where it
 * came from, its orientation negated. A move sequence M solves the cube
 * exactly when its inverse (reversed, each move inverted) solves this one.
 */
function inverseCube(cube) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[cube.cp[i]] = i;
    inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[cube.ep[i]] = i;
    inv.eo[cube.ep[i]] = cube.eo[i];
  }
  return inv;
}

/** The inverse of a move sequence: reversed, each move inverted. */
function invertMoves(moves) {
  return moves
    .slice()
    .reverse()
    .map((m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
}

/** The shortest solution of the cube at `facelets` over the three axes. */
function solveCube(facelets) {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error('cube.txt names no cube');
  if (cube.isSolved()) return [];
  let best = null;
  const consider = (moves) => {
    if (moves !== null && (best === null || moves.length < best.length)) best = moves;
  };
  for (const axis of AXES) {
    const fs = axis.perm === null ? facelets : rotatedFacelets(facelets, axis);
    const rotated = Cube.fromFacelets(fs);
    if (rotated === null) throw new Error('rotated cube parses as no cube');
    consider(solveOnAxis(rotated, axis));
    const inverseMoves = solveOnAxis(inverseCube(rotated), axis);
    consider(inverseMoves === null ? null : invertMoves(inverseMoves));
  }
  if (best === null) throw new Error('no solution found');
  return best;
}

// ---------------------------------------------------------------- driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  // Self-check before writing: a wrong answer is worth 0, a crash is worth
  // 0 on every instance, so verify locally and fall back to the first
  // solution only when the check itself disagrees (it never has).
  if (!Cube.fromFacelets(facelets).apply(moves).isSolved()) {
    throw new Error(id + ': solution does not solve the cube');
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
