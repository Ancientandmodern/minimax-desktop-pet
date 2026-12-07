(() => {
  class MCodePetPlayer {
    constructor(canvas, bundles, initialSkin = 'coral') {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.bundles = bundles; // { coral: { meta, img, label }, m4?: { meta, img, label } }
      this.skinKey = bundles[initialSkin] ? initialSkin : 'coral';
      const active = bundles[this.skinKey];
      this.meta = active.meta;
      this.atlasImg = active.img;
      this.customImg = null;
      this.cellSize = this.meta.cellSize || 320;
      this.canvas.width = this.cellSize;
      this.canvas.height = this.cellSize;

      this.hitCanvas = document.createElement('canvas');
      this.hitCanvas.width = this.cellSize;
      this.hitCanvas.height = this.cellSize;
      this.hitCtx = this.hitCanvas.getContext('2d', { willReadFrequently: true });

      this.enabled = true;
      this.rotationEnabled = true;
      this.state = 'idle_default';
      this.phase = 'loop'; // enter | loop | exit | once
      this.currentClipKey = 'blink';
      this.frameIdx = 0;
      this.lastFrameTime = performance.now();
      this.nextRotationTime = performance.now() + 14000;
      this.rotationCursor = 0;
      this.pendingExitToWorking = false;
      this.pendingWorkOutcome = null;
      this.tapTimes = [];
      this.lastDrawnCell = -1;

      this._raf = null;
      this._tick = this._tick.bind(this);
      this._renderCurrentFrame();
      this._raf = requestAnimationFrame(this._tick);
    }

    getClip(key) {
      return this.meta.clips[key] || this.meta.clips.blink;
    }

    setSkin(skinKey) {
      const target = this.bundles[skinKey] ? skinKey : 'coral';
      if (this.skinKey === target && !this.customImg) return;
      this.skinKey = target;
      const active = this.bundles[target];
      this.meta = active.meta;
      this.atlasImg = active.img;
      const clip = this.getClip(this.currentClipKey);
      if (!clip || !clip.frames || this.frameIdx >= clip.frames.length) {
        this.frameIdx = 0;
      }
      this.lastDrawnCell = -1;
      this._renderCurrentFrame();
    }

    async setCustomImage(dataUrl) {
      if (!dataUrl) {
        this.customImg = null;
        this.lastDrawnCell = -1;
        this._renderCurrentFrame();
        return;
      }
      const img = new Image();
      img.src = dataUrl;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });
      this.customImg = img;
      this._renderCustomFrame(performance.now());
    }

    _renderCustomFrame(now) {
      if (!this.customImg) return;
      const cs = this.cellSize;
      const pad = 12;
      const maxDim = cs - pad * 2;
      const ratio = Math.min(maxDim / this.customImg.width, maxDim / this.customImg.height);
      const dw = this.customImg.width * ratio;
      const dh = this.customImg.height * ratio;

      // Subtle breathing scale anchored near bottom center
      const breathe = this.enabled ? (1 + Math.sin(now / 650) * 0.015) : 1;
      const w = dw * (2 - breathe);
      const h = dh * breathe;
      const dx = (cs - w) / 2;
      const dy = cs - pad - h;

      this.ctx.clearRect(0, 0, cs, cs);
      this.ctx.drawImage(this.customImg, dx, dy, w, h);

      this.hitCtx.clearRect(0, 0, cs, cs);
      this.hitCtx.drawImage(this.customImg, dx, dy, w, h);
    }

    _renderCurrentFrame() {
      if (this.customImg) {
        this._renderCustomFrame(performance.now());
        return;
      }
      const clip = this.getClip(this.currentClipKey);
      const frame = clip.frames[this.frameIdx] || clip.frames[0];
      if (!frame) return;
      if (frame.cell === this.lastDrawnCell) return;
      this.lastDrawnCell = frame.cell;

      const sx = frame.col * this.cellSize;
      const sy = frame.row * this.cellSize;
      this.ctx.clearRect(0, 0, this.cellSize, this.cellSize);
      this.ctx.drawImage(this.atlasImg, sx, sy, this.cellSize, this.cellSize, 0, 0, this.cellSize, this.cellSize);

      this.hitCtx.clearRect(0, 0, this.cellSize, this.cellSize);
      this.hitCtx.drawImage(this.atlasImg, sx, sy, this.cellSize, this.cellSize, 0, 0, this.cellSize, this.cellSize);
    }

    hitTest(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const x = Math.floor(((clientX - rect.left) / rect.width) * this.cellSize);
      const y = Math.floor(((clientY - rect.top) / rect.height) * this.cellSize);
      if (x < 0 || y < 0 || x >= this.cellSize || y >= this.cellSize) return false;
      const alpha = this.hitCtx.getImageData(x, y, 1, 1).data[3];
      return alpha > 16;
    }

    setEnabled(val) {
      this.enabled = Boolean(val);
      this.lastFrameTime = performance.now();
    }

    setRotation(val) {
      this.rotationEnabled = Boolean(val);
      if (val) this.nextRotationTime = performance.now() + 14000;
    }

    _playClip(clipKey, phase) {
      this.currentClipKey = clipKey;
      this.phase = phase;
      this.frameIdx = 0;
      this.lastFrameTime = performance.now();
      this.lastDrawnCell = -1;
      this._renderCurrentFrame();
    }

    startScene(stateKey) {
      const st = this.meta.states[stateKey];
      if (!st) return;
      this.state = stateKey;
      if (stateKey === 'idle_default') {
        this.nextRotationTime = performance.now() + 14000;
      }
      if (st.enter) {
        this._playClip(st.enter, 'enter');
      } else if (st.play_once) {
        this._playClip(st.play_once, 'once');
      } else {
        this._playClip(st.loop || 'blink', 'loop');
      }
    }

    setCodingState(status) {
      if (status === 'working') {
        // 新一轮开始：作废上一轮还没播完的收尾动作
        this.pendingWorkOutcome = null;
        if (this.state === 'working') return;
        if (this.state === 'poke' || this.state === 'angry') {
          // 正在播点击反应：先让它播完，播完由 _advanceFrame 的收尾分支接上工作
          this.pendingExitToWorking = true;
          return;
        }
        if (this.state === 'idle_default') {
          this.startScene('working');
          return;
        }
        if (this.state === 'held') {
          // 被拎着时不打断，松手后由 setHeld 接上
          this.pendingExitToWorking = true;
          return;
        }
        const st = this.meta.states[this.state] || {};
        if (st.exit) {
          this.pendingExitToWorking = true;
          if (this.phase !== 'exit') this._playClip(st.exit, 'exit');
          return;
        }
        // 没有退场片段的状态（egg_conch 等）：直接进工作，不留悬空标记
        this.pendingExitToWorking = false;
        this.startScene('working');
        return;
      }
      if (this.state === 'working') {
        this.pendingWorkOutcome = status;
      }
    }

    setHeld(isHeld) {
      if (isHeld) {
        if (this.state !== 'held') {
          this.state = 'held';
          this._playClip('interact_held', 'loop');
        }
      } else if (this.state === 'held') {
        this.state = 'idle_default';
        this._playClip('blink', 'loop');
        if (this.pendingExitToWorking) {
          this.pendingExitToWorking = false;
          this.startScene('working');
        }
      }
    }

    /**
     * 连点累计：与 Kimi 桌宠一致，5 秒内的点击累计到第 3 次触发小生气。
     * 单击在工作态不打断导演动画，但小生气是明确的用户动作，允许打断。
     */
    noteTap() {
      if (this.state === 'held') return;
      const now = performance.now();
      this.tapTimes = this.tapTimes.filter((t) => now - t <= 5000);
      this.tapTimes.push(now);
      if (this.tapTimes.length === 3) {
        this.tapTimes = [];
        this.pendingExitToWorking = false;
        this.pendingWorkOutcome = null;
        this.startScene('angry');
        return;
      }
      if (this.state === 'working') return;
      this.startScene('poke');
    }

    hasPendingOutcome() {
      return this.pendingWorkOutcome !== null;
    }

    preview(stateKey) {
      this.pendingExitToWorking = false;
      this.pendingWorkOutcome = null;
      this.startScene(stateKey);
    }

    getState() {
      return {
        state: this.state,
        phase: this.phase,
        clip: this.currentClipKey,
        frame: this.frameIdx,
        skin: this.customImg ? 'custom' : this.skinKey,
        enabled: this.enabled,
        rotationEnabled: this.rotationEnabled
      };
    }

    _advanceFrame() {
      const clip = this.getClip(this.currentClipKey);
      if (this.frameIdx + 1 < clip.frames.length) {
        this.frameIdx++;
        this._renderCurrentFrame();
        return;
      }

      const st = this.meta.states[this.state] || {};
      if (this.state === 'working') {
        if (this.phase === 'enter') {
          if (this.pendingWorkOutcome) {
            const route = this.pendingWorkOutcome === 'completed' ? 'director_finish' : 'director_exit';
            this.pendingWorkOutcome = null;
            this._playClip(route, 'exit');
          } else {
            this._playClip(st.loop, 'loop');
          }
        } else if (this.phase === 'loop') {
          if (this.pendingWorkOutcome) {
            const route = this.pendingWorkOutcome === 'completed' ? 'director_finish' : 'director_exit';
            this.pendingWorkOutcome = null;
            this._playClip(route, 'exit');
          } else {
            this.frameIdx = 0;
            this._renderCurrentFrame();
          }
        } else {
          this.state = 'idle_default';
          this._playClip('blink', 'loop');
          this.nextRotationTime = performance.now() + 14000;
        }
        return;
      }

      if (this.phase === 'enter') {
        if (this.pendingExitToWorking && st.exit) {
          this._playClip(st.exit, 'exit');
        } else {
          this._playClip(st.loop, 'loop');
        }
      } else if (this.phase === 'loop') {
        if (this.state === 'idle_default' || this.state === 'held') {
          this.frameIdx = 0;
          this._renderCurrentFrame();
        } else if (st.exit) {
          this._playClip(st.exit, 'exit');
        } else {
          this.state = 'idle_default';
          this._playClip('blink', 'loop');
        }
      } else {
        if (this.pendingExitToWorking) {
          this.pendingExitToWorking = false;
          this.startScene('working');
        } else {
          this.state = 'idle_default';
          this._playClip('blink', 'loop');
          this.nextRotationTime = performance.now() + 14000;
        }
      }
    }

    _tick(now) {
      if (this.customImg) {
        if (this.enabled) this._renderCustomFrame(now);
      } else if (this.enabled) {
        const clip = this.getClip(this.currentClipKey);
        const frame = clip.frames[this.frameIdx] || clip.frames[0];
        const duration = frame ? frame.ms : 120;
        if (now - this.lastFrameTime >= duration) {
          this.lastFrameTime = now;
          this._advanceFrame();
        }

        if (this.rotationEnabled && this.state === 'idle_default' && now >= this.nextRotationTime) {
          const rot = this.meta.idle_rotation || ['idle_quiet', 'idle_active'];
          const nextState = rot[this.rotationCursor % rot.length];
          this.rotationCursor++;
          this.startScene(nextState);
        }
      }
      this._raf = requestAnimationFrame(this._tick);
    }

    destroy() {
      if (this._raf) cancelAnimationFrame(this._raf);
    }
  }

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  window.MCodePetRuntime = {
    async mount(canvas, initialSkin = 'coral') {
      const coralRes = await fetch('assets/atlas.json');
      const coralMeta = await coralRes.json();
      const bundles = {
        coral: {
          label: (coralMeta.skins && coralMeta.skins.coral && coralMeta.skins.coral.label) || '经典海螺版',
          meta: coralMeta,
          img: await loadImg(`assets/${coralMeta.image || 'atlas_320.png'}`)
        }
      };
      try {
        const m4Res = await fetch('assets/atlas_m4.json');
        if (m4Res.ok) {
          const m4Meta = await m4Res.json();
          bundles.m4 = {
            label: (m4Meta.skins && m4Meta.skins.m4 && m4Meta.skins.m4.label) || 'M4 章鱼风衣版',
            meta: m4Meta,
            img: await loadImg(`assets/${m4Meta.image || 'atlas_m4_320.png'}`)
          };
        }
      } catch { /* 回退到经典海螺版 */ }
      return new MCodePetPlayer(canvas, bundles, initialSkin);
    }
  };
})();
