# Rubik's Cube Solver — make.fun bounty

A fast 3×3×3 Rubik's Cube solver: one Node 22 program (`main.ts`) answers
all 10 scrambled cubes of a set in a single run.

## How it works

Herbert Kociemba's two-phase algorithm, as the kit's house baseline
implements it (`cube.mjs` / `twophase.mjs`, derived from cubejs 1.3.2, MIT —
see `NOTICE`). The baseline stops at its first solution of at most 22 moves;
this entry beats it three ways:

1. **Continued search** — after the first solution it keeps searching, within
   a fixed node budget, for a strictly shorter one.
2. **Three axes** — the two-phase search is tied to the U/D axis, so the cube
   is also solved with the F/B axis and the R/L axis on U/D (whole-cube
   rotations, applied to the facelet string with colours relabelled so the
   fixed-centre cubie model still parses), keeping the shortest.
3. **Inverse cube** — the inverse of a solution solves the inverse cube in the
   same number of moves, but the search explores a different tree there, so
   each axis is also solved on the inverse cube and the inverted solution is
   kept when shorter.

All budgets are node counts, never the clock, so two runs write identical
bytes. Only Node's built-in modules and the committed sources run; nothing
is installed and nothing is read from the network.

## Results (practice set)

- **Score 700,906 / 1,000,000** — all 10 instances answered, solutions of
  16–20 moves (par 14–16).
- House baseline (two-phase 1.0.0): 585,405.
- Runtime ≈ 17 s of the 60 s wall; repository ≈ 32 KB of the 1 MiB cap.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (a 54-letter Kociemba facelet string) and writes
`/output/<id>/solution.txt` (moves separated by spaces, half-turn metric).

## Licence

MIT — see `LICENSE`. The two-phase solver is derived from cubejs 1.3.2 (MIT);
its copyright and licence are in `NOTICE` and in the files' headers.
