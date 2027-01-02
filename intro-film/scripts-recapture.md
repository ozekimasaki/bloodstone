# Regenerating the real footage

All footage is real engine output; the stills and sim frames are gitignored
because they are reproducible from the engine.

- High-res stills (Metal / OpenGL), 1600x900:
  dist/bloodstone-view --offscreen <out.png> --scene tests/fixtures/out/parity_<scene>.bscene --width 1600 --height 900 --view <lit|albedo|normal|shadow>
  dist/bloodstone-gl   --offscreen <out.png> --scene tests/fixtures/out/parity.bscene        --width 1600 --height 900 --view lit
- WebGL2 / WebGPU stills + loaders + the 75-frame live sim: serve the repo
  (node tools/serve.mjs --port 4181 --quiet) and drive
  /web/?mode=plain&w=1600&h=900&steps=0[&backend=webgpu]&scene=<path> in a
  browser; for motion call engine.cameraSetAuto(true) then per frame
  cameraTick(1/30,0) + physicsStep(1/30) + renderer.render(-1) and capture the
  canvas. Encode frames: ffmpeg -framerate 30 -i sim/frame_%03d.png ... sim.mp4
- Audio: audio-studio Stable Audio 3 (bed 30 s @120 BPM; tick / land SFX).
