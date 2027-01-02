# REVIEW — Bloodstone README intro (30 s, 1920x1080@30)

Method: `check --json` (0 errors / 0 warnings after fixes), then
`snapshot --at` over the QA frames, read as contact sheets.

## Round 1 (frames 0.5 / 3.5 / 5.5 / 7.5 / 10 / 13 / 16 / 19 / 22 / 25 / 28.5 / 29.75)
- hook 0.5 s: live physics sim, full-bleed, not black; tag reads. PASS
- parity 3.5 / 5.5 s: image holds across hard cuts; only host label + dot
  change (WebGPU -> OpenGL 3.3). Match-cut reads. PASS
- reveal 7.5 s: mark + BLOODSTONE + rule + tagline legible. PASS
- payoff 22 s: count reaches 16,384; "instances - one draw call". PASS
- claim 25 s / end 28.5 / 29.75 s: claim line and end-card urls hold >=2 s. PASS
- FINDING 1: proof A (m9csm lit) and proof D (cross lit) were sparse, subjects
  <40% of frame; weak proof. FIX: A -> the shadow display mode (bold B/W with
  visible cascade bands); B/C/D -> stronger punch-ins (1.1->1.45 / 1.1->1.4 /
  1.6->2.2); D gains a swapping format tag cross.fbx -> cross.usdc so the
  same-geometry-two-formats point reads.
- FINDING 2 (check): tagline on-screen 1.59 s < 1.95 s floor. FIX: reveal slot
  2.5->3.0 s, tagline clip 0.4/2.6; proof shifted to 9.0-20.0; loader cut 18.7.
- FINDING 3 (check): 17 timed clips lacked stable ids. FIX: ids added.

## Round 2 (frames 10 / 13 / 16 / 18 / 19.5 / 29.75)
- 10 s shadow view: cascades visible, label reads. PASS
- 13 s transmission / 16 s DOF: subjects now fill the frame. PASS
- 18 / 19.5 s: cross.fbx -> cross.usdc hard cut, geometry identical, format tag
  swaps. PASS
- 29.75 s: end card held. PASS
- check: 0 errors, 0 warnings.

## Determinism / truth
- All footage is real engine output: fresh 1600x900 offscreen Metal/OpenGL
  renders, WebGL2/WebGPU browser captures, and a 75-frame live physics+orbit
  capture. 4-host hero frame measured: webgl2==webgpu MAE 0.000,
  metal==opengl MAE 0.001, web-vs-metal a uniform ~6/255 tone offset (no
  structural difference) - on-screen claim is "pixel-identical on every host"
  backed by the repo parity gate, not a per-pixel promise about this capture.
- No mockups, no invented UI, no CSS grade on renders.

Residual: proof D subject is a simple two-quad test asset (the shared
cross-format fixture); the close-up + format tags carry the point honestly.