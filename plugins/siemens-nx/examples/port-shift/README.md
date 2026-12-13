# The 2 mm shift

A board revision moves connector J1 **2 mm to the right**. The board outline, mounting holes and installed pose stay fixed. Can you keep the enclosure and still clear the connector by at least **0.50 mm**?

[![Board B overlaps the original opening by 4 mm³. Recentering gives 1.50 mm of clearance.](overview.svg)](index.html)

Open [the interactive review](index.html) locally. Select the shifted board, switch to **Front**, then move the opening from 0 to +1 and +2 mm. The slider calculates the rectangular section. The six saved cases come from measuring the [STEP solids](step/) with Physical Engineering. [The measurement record](cases.json) includes input hashes, versions, solid counts, closest points and overlap volumes.

Try this request in Codex with Siemens NX enabled.

> Review the shifted Port Shift case. Identify the two interfering parts and calculate the smallest opening shift that clears J1 by 0.50 mm. Compare it with recentering the opening. Keep the mounting pattern and board fixed. Show the evidence before making any changes.

## Read the result

The 13 × 8 mm opening surrounds a 10 × 4 mm connector section. With the original board, each side has 1.50 mm of clearance. Board B moves the connector's right edge to X = 7 mm. The opening ends at X = 6.50 mm. Through a 2 mm wall the overlap is **0.50 × 4 × 2 = 4 mm³**.

Shifting the cutout **+1 mm** just meets the minimum. Moving it **+2 mm** restores 1.50 mm on each side. The wider control already passes and needs no change.

| Case ID | Panel | Board | Closest gap | Shared material | Decision |
| --- | --- | --- | ---: | ---: | --- |
| `baseline` | A | A | 1.50 mm | 0 mm³ | Pass |
| `shifted` | A | B | 0 mm | 4 mm³ | Fail, interference |
| `corrected` | B | B | 1.50 mm | 0 mm³ | Pass |
| `wide` | 16 mm opening | B | 1.00 mm | 0 mm³ | Pass, keep panel |
| `limit` | A | J1 at +1 mm | 0.50 mm | 0 mm³ | Pass at the limit |
| `contact` | A | J1 at +1.50 mm | 0 mm | 0 mm³ | Fail, touching |

## Reproduce it

From the installed `siemens-nx` plugin directory run the following command to check the supplied hashes and analytic result. It requires Node only.

```sh
node runtime/cli.mjs example shifted
```

For a fresh measurement, set `SIEMENS_NX_FIT_PYTHON` to the absolute path of a Python interpreter with the [optional CAD dependency](../../runtime/requirements.txt). The following shell commands create separate reviews so the failed evidence remains available. The checker and verifier exit 2 for measured failures, 0 for passes and 1 for incomplete or refused checks.

```sh
work=$(cd "$(mktemp -d)" && pwd -P)
node runtime/cli.mjs handoff shifted "$work/shifted"
"$SIEMENS_NX_FIT_PYTHON" -I -B runtime/check_fit.py "$work/shifted" || test "$?" -eq 2
node runtime/cli.mjs verify "$work/shifted" || test "$?" -eq 2

node runtime/cli.mjs handoff corrected "$work/corrected"
"$SIEMENS_NX_FIT_PYTHON" -I -B runtime/check_fit.py "$work/corrected"
node runtime/cli.mjs verify "$work/corrected"
printf 'Review files in %s\n' "$work"
```

Compare each `fit/fit.json` and `fit/fit.step`. Only the shifted review should contain `fit/interference.step`. The two reviews use the same [board B](step/board-b.step). Check that the Ø2 mm indexing hole remains at (X, Z) = (−12, 6) mm and the counterbored mounts at (±19, 0) mm on [panel A](step/panel-a.step) and [panel B](step/panel-b.step).

These are original synthetic solids in a shared millimeter frame. The panel occupies Y = 0 to 2 mm, with +X right and +Z up. The board carries 17 solids, including J1 and its eight pads. Apply no additional placement. The example covers nominal installed fit only. It leaves NX-native editing, tolerance stacks, insertion paths and hardware validation open. See [the handoff guide](../../references/handoff.md) to check your own STEP pair or use Physical Engineering.
