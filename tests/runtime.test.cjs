const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '..');
const atlasJsonPath = path.join(appRoot, 'assets', 'atlas.json');
const atlasPngPath = path.join(appRoot, 'assets', 'atlas_320.png');

assert.ok(fs.existsSync(atlasJsonPath), 'atlas.json missing');
assert.ok(fs.existsSync(atlasPngPath), 'atlas_320.png missing');

const meta = JSON.parse(fs.readFileSync(atlasJsonPath, 'utf8'));
assert.equal(meta.cellSize, 320);
assert.equal(meta.cols, 12);
assert.ok(meta.uniqueCells > 0);
assert.ok(meta.skins && meta.skins.coral, 'Coral skin metadata missing');
assert.ok(fs.existsSync(path.join(appRoot, 'assets', meta.skins.coral.image)), 'Coral skin atlas missing');
assert.ok(
  !fs.existsSync(path.join(appRoot, 'assets', 'atlas_320_midnight.png')),
  'Midnight skin atlas should have been removed'
);

const m4JsonPath = path.join(appRoot, 'assets', 'atlas_m4.json');
const m4PngPath = path.join(appRoot, 'assets', 'atlas_m4_320.png');
assert.ok(fs.existsSync(m4JsonPath), 'atlas_m4.json missing');
assert.ok(fs.existsSync(m4PngPath), 'atlas_m4_320.png missing');
const m4Meta = JSON.parse(fs.readFileSync(m4JsonPath, 'utf8'));
assert.equal(m4Meta.cellSize, 320);
assert.equal(m4Meta.cols, 12);
assert.ok(m4Meta.uniqueCells > 0);
assert.ok(m4Meta.skins && m4Meta.skins.m4, 'M4 skin metadata missing');
assert.ok(fs.existsSync(path.join(appRoot, 'assets', m4Meta.skins.m4.image)), 'M4 skin atlas missing');

const requiredClips = [
  'blink', 'conch_enter', 'conch_loop', 'conch_exit',
  'audio_enter', 'audio_loop', 'audio_exit', 'egg_conch',
  'director_enter', 'director_loop', 'director_finish', 'director_exit',
  'interact_held', 'interact_poke', 'interact_angry'
];
for (const c of requiredClips) {
  assert.ok(meta.clips[c], `Missing coral clip: ${c}`);
  assert.ok(meta.clips[c].frames.length > 0, `Empty coral clip: ${c}`);
  assert.ok(m4Meta.clips[c], `Missing m4 clip: ${c}`);
  assert.ok(m4Meta.clips[c].frames.length > 0, `Empty m4 clip: ${c}`);
}

const requiredStates = ['idle_default', 'idle_quiet', 'idle_active', 'egg_conch', 'working', 'held', 'poke', 'angry'];
for (const s of requiredStates) {
  assert.ok(meta.states[s], `Missing coral state: ${s}`);
  assert.ok(m4Meta.states[s], `Missing m4 state: ${s}`);
}

console.log(`runtime.test.cjs: ALL PASSED (coral=${meta.uniqueCells} cells, m4=${m4Meta.uniqueCells} cells, ${requiredClips.length} clips each)`);
