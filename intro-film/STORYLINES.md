# Storylines — Bloodstone README intro (~30 s)

Subject: a deterministic 3D engine in Blood, one core, four render hosts
(WebGL2 / WebGPU / Metal / OpenGL 3.3), pixel-parity verified. Real engine
renders only (parity fixtures + fresh 1600x900 offscreen captures + a live
physics/orbit capture). No mockups.

## A. "The Same Frame" (RECOMMENDED — the claim is the picture)
- Device: match cuts / one frame that never changes. Form: hard cuts on the
  beat where the image holds and only the renderer label swaps, then real
  motion, then proof beats.
- Viewer sees: a live physics render; then the identical frame re-labelled
  WebGL2 -> WebGPU -> Metal -> OpenGL; then glass, shadows, DOF, FBX/USD;
  then 16,384 instances in one draw; then the mark. Feels: "wait, it's the
  same pixels on every backend?"
- First 2 s: full-bleed live simulation (spheres settling, camera orbiting),
  tag "WebGL2 - live".
- Beats: hook(live) -> match-cut parity -> reveal(wordmark) -> proof x4 ->
  payoff(16k) -> claim -> end card.
- Look: brand near-black #0d0d14 ground for type cards, full-bleed real
  renders elsewhere; crimson #ff1f49 accent on one word/number per shot;
  Inter 900 display, IBM Plex Mono labels.
- Sound: 120 BPM minimal electronic bed; dry tick on each match cut; weighted
  land on the end card.

## B. "One Core, Four Windows"
- Device: split screen to one. Form: four live panes (one per host) play the
  same sim at once, then collapse into a single pane as the parity claim lands.
- Feels: a control room converging. Stronger motion, weaker single-image proof.

## C. "The Frame That Refuses to Differ"
- Device: a number lands. Form: a difference counter reads 0.000 while the
  camera tours renders; the zero is the hero.
- Feels: forensic. Risks reading as a dashboard (banned tell).

Picked: A. B and C kept here for a later switch.