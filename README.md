# Squeeze — png-squeeze-01

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/an9str0m/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/an9str0m/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Entry for the make.fun competition
[png-squeeze-01-run-20261127](https://make.fun/bounty/png-squeeze-01-run-20261127)
("Squeeze screenshots into the smallest PNG, 27 November 2026").

`main.ts` rewrites each screenshot in `/input/<id>/image.png` as the
smallest lossless PNG it can manage with Node's standard library alone,
and writes it to `/output/<id>/image.png`. For every image it screens the
lossless forms that can hold the image exactly — palette (colour type 3),
grey (0), grey+alpha (4), RGB (2), RGBA (6), and tRNS keying where a
single transparent value allows it — filters each form's rows (fixed
Paeth/Up/Sub/Average/None, or the per-row minimum-sum choice among the
five PNG filters), deflates at zlib level 9 under both the default and
the filtered strategy, and keeps the smallest whole file. Every pixel,
including the colour of fully transparent pixels, decodes back exactly,
and the program is deterministic: the same input always yields the same
bytes.

On the kit's practice set the entry scores 678,567 against the house
baseline fixed-paeth 1.0.0's 420,399, beating the baseline's byte count
on all eight instances.

Run it with:

    MAKEFUN_INPUT_DIR=<input dir> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts

License: MIT (see `LICENSE`).
