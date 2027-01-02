# SPEC — Bloodstone README intro

GOAL:    A reader of the README remembers "one core, four renderers, the same
         pixels" and clicks through to the repo / docs.
OUTPUT:  HyperFrames, 1920x1080, 30 fps.
TIME:    30.0 s x 30 = 900 frames. v2: every render beat is a REAL rendered
         video (engine camera orbit / physics), not a still; parity is a 0.5 s
         per-host strobe; proof beats 2.9 s with slow-mo playback rates. Music 120 BPM -> beat 0.5 s = 15 frames.
         Match cuts land on whole beats (global 3,4,5 s; loader cut 18.7 s).
LOOK:    Ground for type cards: brand near-black #0d0d14, flat, 0% grain.
         Full-bleed shots are the real renders themselves (no grade, no CSS
         filter); their own dark-blue sky is the ground there.
         Ink #f5f7fa; muted ink #9aa3b2; ONE accent crimson #ff1f49, allowed
         on: the parity host label, the payoff number, the end-card rule.
         Display: Inter 900, 96 px, tracking -0.02em (wordmark 120 px).
         Labels/numbers: IBM Plex Mono 500, 34 px, tracking 0.02em.
         Light/depth: type cards carry a 0.55 contact shadow (0 8px 24px
         rgba(0,0,0,.55)); no glow, no vignette, no grain on renders.
OBJECTS: The Bloodstone mark (assets/brand/mark.png, the brand's own file).
         Real renders: showcase (physics), m9csm shadows, m10trans glass,
         m11dof depth-of-field, m16 fbx/usdc cross model, m15big 16k cubes.
         A live simulation video (assets/renders/sim.mp4, 75 captured frames).
         Host labels: WebGL2 / WebGPU / Metal / OpenGL 3.3 (real host names).
MOTION:  enter = power4.out 0.18 s; camera push = power2.inOut 2.6 s scale
         1.00->1.07 on a child wrapper; match cut = hard cut (0 s); count-up =
         power1.out 1.6 s; end-card mark = power3.out 0.5 s slide+scale;
         wordmark wipe = clip-path inset 0.45 s power3.inOut. One hero move
         per shot; secondary label enter +0.12 s, travels 60% as far.
SHOTS:   (global s; frames @30)
  hook    0.0-2.5   (0-75)    live sim video full-bleed; tag "WebGL2 - live".
                              hands off by freezing to the step-0 frame.
  parity  2.5-4.5   (75-135)  same frame, 4 hard match cuts @3/4/5 s; host
                              label swaps bottom-left; title "Same frame.
                              Four renderers."; 4-dot progress. tick @3,4,5.
  reveal  4.5-7.5   (135-225) brand ground; mark slides in from left, wordmark
                              BLOODSTONE wipes in beside; tagline "A
                              deterministic 3D engine written in Blood".
  proof   7.5-19.0  (225-570) 4 beats, one push each:
            A 7.5-10.4  shadow orbit video "Cascaded shadow maps - 4 slots"
            B 10.4-13.3 trans orbit video"Transmission + dispersion"
            C 13.3-16.2 agx orbit video  "SSAO - DOF - AgX tonemap"
            D 16.2-19.0 fbx zoom video @16.2 "FBX - USD - glTF import"
  payoff  19.0-23.0 (570-690) m15big full-bleed slow push; count 0->16,384
                              then "instances - one draw call". accent number.
  claim   23.0-26.0 (690-780) showcase metal still, calm; one line
                              "One core. Pixel-identical on every host."
  end     26.0-30.0 (780-900) brand ground; mark + BLOODSTONE + rule +
                              github.com/ozekimasaki/bloodstone +
                              ozekimasaki.github.io/bloodstone ; hold >=2 s.
                              land SFX @26.5.
BANNED:  dark void with small floating elements; glow/bloom/neon/particles;
         purple-blue gradients / glass cards; cream-paper-serif-mono-label;
         everything fading+sliding up; three cards in a row; KPI grids;
         title over a dimmed screenshot; docked corner logo; HUD readouts as
         decoration; text drifting while read; CSS filters on renders.
QA:      frames 0, 30, 90, 120, 150, 200, 240, 300, 420, 540, 570, 640, 700,
         760, 820, 880: hook not black; parity image identical across cuts
         with only label changing; wordmark legible; each proof label reads;
         payoff number reaches 16,384; end card holds urls >=2 s; no overflow.