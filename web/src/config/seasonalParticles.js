const SEASON_CLASS_MAP = {
  SPRING: 'theme-spring',
  EARLY_SUMMER: 'theme-early-summer',
  LATE_SUMMER: 'theme-late-summer',
  AUTUMN: 'theme-autumn',
  WINTER: 'theme-winter',
};

export function getCurrentSeasonTheme() {
  const month = new Date().getMonth();
  if (month >= 2 && month <= 4) return 'SPRING';
  if (month === 5) return 'EARLY_SUMMER';
  if (month === 6 || month === 7) return 'LATE_SUMMER';
  if (month >= 8 && month <= 10) return 'AUTUMN';
  return 'WINTER';
}

export function getCurrentSeasonClass() {
  return SEASON_CLASS_MAP[getCurrentSeasonTheme()] || 'theme-winter';
}

class Sakura {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = (Math.random() * 4 + 6) * this.depth;
    this.vy = (Math.random() * 1.5 + 0.6) * this.depth;
    this.vx = (Math.random() - 0.5) * 0.5 * this.depth;
    this.opacity = (Math.random() * 0.5 + 0.3) * this.depth;
    this.fillColor = `rgba(245, 240, 245, ${this.opacity.toFixed(3)})`;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.04;
  }

  update() {
    this.y += this.vy;
    this.x += this.vx + Math.sin(this.angle) * 0.3 * this.depth;
    this.angle += this.spin;
    if (this.y > this.h + this.size) {
      if (this.noRespawn) { this.dead = true; return; }
      this.y = -20;
      this.x = Math.random() * this.w;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.beginPath();
    ctx.moveTo(0, this.size);
    ctx.bezierCurveTo(this.size * 1.2, this.size * 0.3, this.size * 0.8, -this.size, 0, -this.size * 0.8);
    ctx.bezierCurveTo(-this.size * 0.5, -this.size, -this.size * 0.8, this.size * 0.2, 0, this.size);
    ctx.fillStyle = this.fillColor;
    ctx.fill();
    ctx.restore();
  }
}

class Lantern {
  constructor(w, h) {
    this.depth = Math.random() * 0.7 + 0.3;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.width = 22 * this.depth;
    this.height = 34 * this.depth;
    this.vy = -(Math.random() * 1.2 + 0.2) * this.depth;
    this.vx = (Math.random() - 0.5) * 0.2 * this.depth;
    this.opacity = (Math.random() * 0.4 + 0.6) * this.depth;
    this.wobble = Math.random() * Math.PI * 2;
  }

  update() {
    this.y += this.vy;
    this.wobble += 0.01;
    this.x += this.vx + Math.sin(this.wobble) * 0.2 * this.depth;

    if (this.y < -50) {
      if (this.noRespawn) { this.dead = true; return; }
      let spawnY = this.h + 20;
      const contentContainer = document.getElementById('content-bounds');
      if (contentContainer) {
        const cb = contentContainer.getBoundingClientRect().bottom;
        if (cb > 0 && cb < this.h) spawnY = cb + 30;
      }
      this.y = spawnY + Math.random() * 50;
      this.x = Math.random() * this.w;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(Math.sin(this.wobble) * 0.05);

    // Soft halo without expensive per-frame Gaussian shadowBlur
    const haloPad = 8 * this.depth;
    ctx.beginPath();
    ctx.roundRect(-this.width / 2 - haloPad, -this.height / 2 - haloPad, this.width + haloPad * 2, this.height + haloPad * 2, 10 * this.depth);
    ctx.fillStyle = `rgba(245, 158, 11, ${(this.opacity * 0.18).toFixed(3)})`;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-this.width / 2, -this.height / 2, this.width, this.height, 6 * this.depth);
    ctx.fillStyle = `rgba(251, 191, 36, ${this.opacity})`;
    ctx.fill();

    ctx.fillStyle = `rgba(220, 38, 38, ${this.opacity * 0.9})`;
    ctx.font = `bold ${this.width * 0.75}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('祭', 0, 0);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(-this.width / 2, -this.height / 2, this.width, 4 * this.depth);
    ctx.fillRect(-this.width / 2, this.height / 2 - 4 * this.depth, this.width, 4 * this.depth);
    ctx.restore();
  }
}

class Snow {
  constructor(w, h, { color = '255, 255, 255', sizeMin = 2, opacityMin = 0.2, lineWidthMin = 0.5, lineScale = 1 } = {}) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = (Math.random() * sizeMin + sizeMin) * this.depth;
    this.vy = (Math.random() * 1.5 + 0.2) * this.depth * 0.75;
    this.opacity = Math.min(1, (Math.random() * (1 - opacityMin) + opacityMin) * (0.65 + 0.35 * this.depth));
    this.rotation = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.02 * 0.75;
    const swayRoll = Math.random();
    this.swayPhase = Math.random() * Math.PI * 2;
    this.swayDir = Math.random() < 0.5 ? 1 : -1;
    if (swayRoll < 0.3) {
      // Fall straight / near-straight
      this.swaySpeed = 0;
      this.swayAmp = 0;
    } else if (swayRoll < 0.7) {
      // Gentle varied sway
      this.swaySpeed = (Math.random() * 0.015 + 0.008) * (0.5 + this.depth * 0.5);
      this.swayAmp = (Math.random() * 0.3 + 0.12) * this.depth;
    } else {
      // Wider varied drift
      this.swaySpeed = (Math.random() * 0.022 + 0.014) * (0.5 + this.depth * 0.5);
      this.swayAmp = (Math.random() * 0.55 + 0.3) * this.depth;
    }
    this.color = color;
    this.lineWidthMin = lineWidthMin;
    this.lineScale = lineScale;
  }

  update() {
    this.y += this.vy;
    if (this.swayAmp > 0) {
      this.swayPhase += this.swaySpeed;
      this.x += Math.sin(this.swayPhase) * this.swayAmp * this.swayDir;
    }
    this.rotation += this.spin;
    if (this.y > this.h + 20) {
      if (this.noRespawn) { this.dead = true; return; }
      this.y = -20;
      this.x = Math.random() * this.w;
    }
    if (this.x > this.w + 20) this.x = -20;
    else if (this.x < -20) this.x = this.w + 20;
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -this.size * 2);
      ctx.moveTo(0, -this.size);
      ctx.lineTo(this.size * 0.5, -this.size * 1.5);
      ctx.moveTo(0, -this.size);
      ctx.lineTo(-this.size * 0.5, -this.size * 1.5);
      ctx.rotate(Math.PI / 3);
    }
    ctx.strokeStyle = `rgba(${this.color}, ${this.opacity})`;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(this.lineWidthMin, this.lineScale * this.depth);
    ctx.stroke();
    ctx.restore();
  }
}

class AutumnLeaf {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = (Math.random() * 12 + 12) * this.depth;
    this.vy = (Math.random() * 1.2 + 0.64) * this.depth;
    this.vx = (Math.random() - 0.5) * 1.2 * this.depth;
    this.opacity = (Math.random() * 0.6 + 0.4) * this.depth;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.04;
    const colors = ['#dc2626', '#ea580c', '#d97706', '#991b1b'];
    this.color = colors[Math.floor(Math.random() * colors.length)];
  }

  update() {
    this.y += this.vy;
    this.x += this.vx + Math.sin(this.angle) * 0.4 * this.depth;
    this.angle += this.spin;
    if (this.y > this.h + this.size) {
      if (this.noRespawn) { this.dead = true; return; }
      this.y = -20;
      this.x = Math.random() * this.w;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.globalAlpha = this.opacity * ctx.globalAlpha;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.moveTo(0, -this.size);
    ctx.lineTo(this.size * 0.3, -this.size * 0.2);
    ctx.lineTo(this.size * 0.9, -this.size * 0.3);
    ctx.lineTo(this.size * 0.4, this.size * 0.2);
    ctx.lineTo(this.size * 0.6, this.size * 0.8);
    ctx.lineTo(this.size * 0.1, this.size * 0.4);
    ctx.lineTo(this.size * 0.1, this.size * 1.2);
    ctx.lineTo(-this.size * 0.1, this.size * 1.2);
    ctx.lineTo(-this.size * 0.1, this.size * 0.4);
    ctx.lineTo(-this.size * 0.6, this.size * 0.8);
    ctx.lineTo(-this.size * 0.4, this.size * 0.2);
    ctx.lineTo(-this.size * 0.9, -this.size * 0.3);
    ctx.lineTo(-this.size * 0.3, -this.size * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

class Rain {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.length = (Math.random() * 15 + 5) * this.depth;
    this.vy = (Math.random() * 20 + 10) * this.depth;
    this.vx = -1 * this.depth;
    this.opacity = (Math.random() * 0.3 + 0.1) * this.depth;
  }

  update() {
    this.y += this.vy;
    this.x += this.vx;
    if (this.y > this.h || this.x < -20) {
      if (this.noRespawn) { this.dead = true; return; }
      if (Math.random() > 0.5) {
        this.y = -20;
        this.x = Math.random() * this.w + 50;
      } else {
        this.x = this.w + 20;
        this.y = Math.random() * this.h;
      }
    }
  }

  draw(ctx) {
    ctx.beginPath();
    ctx.moveTo(this.x, this.y);
    ctx.lineTo(this.x + this.vx, this.y + this.length);
    ctx.strokeStyle = `rgba(148, 163, 184, ${this.opacity})`;
    ctx.lineWidth = Math.max(0.5, 1 * this.depth);
    ctx.stroke();
  }
}

class SunShower {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.length = (Math.random() * 15 + 10) * this.depth;
    this.vy = (Math.random() * 15 + 15) * this.depth;
    this.vx = 4 * this.depth;
    this.opacity = (Math.random() * 0.2 + 0.1) * this.depth;
  }

  update() {
    this.y += this.vy;
    this.x += this.vx;
    if (this.y > this.h || this.x > this.w + 20) {
      if (this.noRespawn) { this.dead = true; return; }
      if (Math.random() > 0.5) {
        this.y = -20;
        this.x = Math.random() * this.w - 50;
      } else {
        this.x = -20;
        this.y = Math.random() * this.h;
      }
    }
  }

  draw(ctx) {
    ctx.beginPath();
    ctx.moveTo(this.x, this.y);
    ctx.lineTo(this.x + this.vx, this.y + this.length);
    ctx.strokeStyle = `rgba(14, 165, 233, ${this.opacity})`;
    ctx.lineWidth = Math.max(0.5, 1.5 * this.depth);
    ctx.stroke();
  }
}

class BambooLeaf {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = (Math.random() * 6 + 10) * this.depth;
    this.vy = (Math.random() * 1.5 + 1.0) * this.depth;
    this.vx = (Math.random() * 2 + 1) * this.depth;
    this.opacity = (Math.random() * 0.6 + 0.4) * this.depth;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.08;
    const colors = ['#10b981', '#059669', '#34d399', '#a3e635'];
    this.color = colors[Math.floor(Math.random() * colors.length)];
  }

  update() {
    this.y += this.vy;
    this.x += this.vx + Math.sin(this.angle) * 0.8 * this.depth;
    this.angle += this.spin;
    if (this.y > this.h + this.size || this.x > this.w + this.size) {
      if (this.noRespawn) { this.dead = true; return; }
      if (Math.random() > 0.5) {
        this.y = -20;
        this.x = Math.random() * this.w - 50;
      } else {
        this.x = -20;
        this.y = Math.random() * this.h;
      }
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.globalAlpha = this.opacity * ctx.globalAlpha;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.moveTo(0, -this.size * 1.5);
    ctx.quadraticCurveTo(this.size * 0.4, 0, 0, this.size * 1.5);
    ctx.quadraticCurveTo(-this.size * 0.4, 0, 0, -this.size * 1.5);
    ctx.fill();
    ctx.restore();
  }
}

class GinkgoLeaf {
  constructor(w, h) {
    this.depth = Math.random() * 0.8 + 0.2;
    this.w = w;
    this.h = h;
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.size = (Math.random() * 8 + 12) * this.depth;
    this.vy = (Math.random() * 1.2 + 0.64) * this.depth;
    this.vx = (Math.random() - 0.5) * 1.2 * this.depth;
    this.opacity = (Math.random() * 0.6 + 0.4) * this.depth;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.048;
    const colors = ['#facc15', '#eab308', '#f59e0b', '#fbbf24'];
    this.color = colors[Math.floor(Math.random() * colors.length)];
  }

  update() {
    this.y += this.vy;
    this.x += this.vx + Math.sin(this.angle) * 0.4 * this.depth;
    this.angle += this.spin;
    if (this.y > this.h + this.size) {
      if (this.noRespawn) { this.dead = true; return; }
      this.y = -20;
      this.x = Math.random() * this.w;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.globalAlpha = this.opacity * ctx.globalAlpha;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.moveTo(0, this.size * 0.5);
    ctx.lineTo(0, this.size);
    ctx.lineTo(this.size * 0.1, this.size);
    ctx.lineTo(this.size * 0.1, this.size * 0.5);
    ctx.arc(0, this.size * 0.5, this.size, Math.PI + 0.2, Math.PI * 2 - 0.2, false);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

const DARK_SEASON_CONFIG = {
  SPRING: { count: 30, create: (w, h) => new Sakura(w, h) },
  EARLY_SUMMER: { count: 80, create: (w, h) => new Rain(w, h) },
  LATE_SUMMER: { count: 12, create: (w, h) => new Lantern(w, h) },
  AUTUMN: { count: 31, create: (w, h) => new AutumnLeaf(w, h) },
  WINTER: {
    count: 43,
    create: (w, h) =>
      new Snow(w, h, { color: '255, 255, 255', sizeMin: 2.5, opacityMin: 0.78, lineWidthMin: 0.9, lineScale: 1.3 }),
  },
};

const LIGHT_SEASON_CONFIG = {
  SPRING: { count: 30, create: (w, h) => new Sakura(w, h) },
  EARLY_SUMMER: { count: 100, create: (w, h) => new SunShower(w, h) },
  LATE_SUMMER: { count: 35, create: (w, h) => new BambooLeaf(w, h) },
  AUTUMN: { count: 31, create: (w, h) => new GinkgoLeaf(w, h) },
  WINTER: {
    count: 43,
    create: (w, h) =>
      new Snow(w, h, { color: '75, 97, 161', sizeMin: 3.8, opacityMin: 0.88, lineWidthMin: 1.9, lineScale: 2.5 }),
  },
};

const DESKTOP_REF_AREA = 1440 * 900;
const MIN_DENSITY_SCALE = 0.3;

export function getParticleDensityScale(w, h) {
  if (!w || !h || w <= 0 || h <= 0) return 1;
  return Math.min(1, Math.max(MIN_DENSITY_SCALE, (w * h) / DESKTOP_REF_AREA));
}

export function getScaledParticleCount(baseCount, w, h) {
  return Math.max(1, Math.round(baseCount * getParticleDensityScale(w, h)));
}

export function getSeasonalParticleSpec({ isDark, w, h }) {
  const theme = getCurrentSeasonTheme();
  const table = isDark ? DARK_SEASON_CONFIG : LIGHT_SEASON_CONFIG;
  const baseSpec = table[theme] || table.WINTER;
  if (!w || !h) return baseSpec;
  return {
    ...baseSpec,
    count: getScaledParticleCount(baseSpec.count, w, h),
  };
}

export function spawnOffscreenParticle(spec, w, h) {
  const p = spec.create(w, h);
  if (p.vy < 0) {
    let spawnY = h + 20;
    const contentContainer = document.getElementById('content-bounds');
    if (contentContainer) {
      const cb = contentContainer.getBoundingClientRect().bottom;
      if (cb > 0 && cb < h) spawnY = cb + 30;
    }
    p.y = spawnY + Math.random() * 40;
  } else {
    p.y = -20 - Math.random() * 40;
  }
  return p;
}

export function createSeasonalParticles({ w, h, isDark, startOffscreen = true }) {
  const spec = getSeasonalParticleSpec({ isDark, w, h });
  const particles = Array.from({ length: spec.count }, () => spec.create(w, h));

  if (startOffscreen) {
    particles.forEach((p) => {
      if (p.vy < 0) {
        let spawnY = h + 20;
        const contentContainer = document.getElementById('content-bounds');
        if (contentContainer) {
          const cb = contentContainer.getBoundingClientRect().bottom;
          if (cb > 0 && cb < h) spawnY = cb + 30;
        }
        p.y = spawnY + Math.random() * (h / 2);
      } else {
        p.y = -20 - Math.random() * (h / 2);
      }
    });
  }

  particles.sort((a, b) => a.depth - b.depth);
  return particles;
}
