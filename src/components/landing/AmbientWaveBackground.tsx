import { useEffect, useRef } from 'react';

interface AmbientWaveBackgroundProps {
  fixed?: boolean;
  theme?: 'dark' | 'light';
  className?: string;
}

const GRAIN_PATTERN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/**
 * Self-contained monochrome wave canvas + subtle film grain.
 * Serves as the automatic fallback when the unified background video is
 * paused/disabled by mobile viewport, Data Saver, prefers-reduced-motion, or
 * playback restrictions — matching both obsidian Dark and silver-pearl Light visuals.
 */
export function AmbientWaveBackground({
  fixed = true,
  theme = 'dark',
  className = '',
}: AmbientWaveBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let time = 0;
    let lastStamp = performance.now();

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      width = canvas.clientWidth || window.innerWidth;
      height = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (t: number) => {
      if (width <= 0 || height <= 0) return;
      const isLight = theme === 'light';

      if (isLight) {
        // Cool editorial pearl base so white cards (#ffffff) pop and white ribbon highlights remain legible
        const baseGrad = ctx.createLinearGradient(0, 0, width, height);
        baseGrad.addColorStop(0, '#eef2f8');
        baseGrad.addColorStop(0.48, '#e6ecf5');
        baseGrad.addColorStop(1, '#dde5f1');
        ctx.fillStyle = baseGrad;
        ctx.fillRect(0, 0, width, height);

        // Soft upper-right skylight & centered daylight horizon glow without washing out waves
        const skyGlow = ctx.createRadialGradient(
          width * 0.76,
          height * 0.16,
          10,
          width * 0.72,
          height * 0.22,
          Math.max(width, height) * 0.55,
        );
        skyGlow.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
        skyGlow.addColorStop(0.45, 'rgba(244, 248, 255, 0.34)');
        skyGlow.addColorStop(1, 'rgba(230, 236, 246, 0)');
        ctx.fillStyle = skyGlow;
        ctx.fillRect(0, 0, width, height);

        const horizonY = height * 0.62;
        const halo = ctx.createRadialGradient(
          width * 0.58,
          horizonY,
          Math.min(width, height) * 0.03,
          width * 0.56,
          horizonY,
          Math.max(width, height) * 0.52,
        );
        halo.addColorStop(0, 'rgba(255, 255, 255, 0.68)');
        halo.addColorStop(0.42, 'rgba(226, 234, 247, 0.30)');
        halo.addColorStop(1, 'rgba(226, 234, 247, 0)');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);

        // Soft silver ambient horizon glow (anchored slightly below center for hero legibility)
        const horizonY = height * 0.62;
        const halo = ctx.createRadialGradient(
          width * 0.52,
          horizonY,
          Math.min(width, height) * 0.04,
          width * 0.5,
          horizonY,
          Math.max(width, height) * 0.68,
        );
        halo.addColorStop(0, 'rgba(225, 232, 245, 0.14)');
        halo.addColorStop(0.42, 'rgba(130, 142, 162, 0.06)');
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, width, height);
      }

      const ribbonCount = width < 640 ? (isLight ? 10 : 9) : isLight ? 15 : 13;
      const stepX = width < 640 ? 16 : 12;

      for (let r = 0; r < ribbonCount; r++) {
        const ratio = r / (ribbonCount - 1);
        const baseY = isLight
          ? height * (0.14 + ratio * 0.74)
          : height * (0.28 + ratio * 0.54);
        const ampPrimary = (isLight ? 24 + ratio * 32 : 18 + ratio * 26) * (height < 640 ? 0.72 : 1);
        const ampSecondary = (isLight ? 12 : 9) + (1 - ratio) * 14;
        const freqPrimary = 0.002 + ratio * 0.00085;
        const freqSecondary = 0.0042 - ratio * 0.00055;
        const speed = (isLight ? 0.24 : 0.34) + ratio * 0.065;
        const phase = r * 0.58;

        const points: Array<{ x: number; y: number }> = [];
        for (let x = -stepX; x <= width + stepX; x += stepX) {
          const envelope = Math.sin(Math.min(1, Math.max(0, x / Math.max(1, width))) * Math.PI);
          const y =
            baseY +
            (Math.sin(x * freqPrimary + t * speed + phase) * ampPrimary +
              Math.cos(x * freqSecondary - t * (speed * 0.75) + phase * 1.4) * ampSecondary) *
              (0.48 + 0.52 * envelope);
          points.push({ x, y });
        }

        const buildRibbonPath = (yOffset = 0) => {
          ctx.beginPath();
          for (let i = 0; i < points.length; i++) {
            const pt = points[i];
            if (i === 0) ctx.moveTo(pt.x, pt.y + yOffset);
            else ctx.lineTo(pt.x, pt.y + yOffset);
          }
        };

        const centerAlpha = 0.06 + Math.sin(ratio * Math.PI) * 0.16;

        // Fill flowing silver-white silk ribbon veils before stroking edges so crests stay sharp
        if (isLight ? r % 2 === 0 || r === ribbonCount - 1 : r % 2 === 0) {
          buildRibbonPath(0);
          ctx.lineTo(width + stepX, height + 24);
          ctx.lineTo(-stepX, height + 24);
          ctx.closePath();

          const veil = ctx.createLinearGradient(0, baseY - 26, 0, baseY + 140);
          if (isLight) {
            const veilAlpha = 0.14 + Math.sin(ratio * Math.PI) * 0.16;
            veil.addColorStop(0, `rgba(138, 154, 182, ${veilAlpha.toFixed(3)})`);
            veil.addColorStop(0.32, `rgba(255, 255, 255, ${(veilAlpha * 1.45).toFixed(3)})`);
            veil.addColorStop(0.68, `rgba(182, 196, 218, ${(veilAlpha * 0.55).toFixed(3)})`);
            veil.addColorStop(1, 'rgba(230, 236, 246, 0)');
          } else {
            veil.addColorStop(0, `rgba(220, 228, 242, ${(centerAlpha * 0.22).toFixed(3)})`);
            veil.addColorStop(1, 'rgba(0, 0, 0, 0)');
          }
          ctx.fillStyle = veil;
          ctx.fill();
        }

        // Primary monochrome metallic crest line
        buildRibbonPath(0);
        const crestStroke = ctx.createLinearGradient(0, baseY - 35, width, baseY + 35);

        if (isLight) {
          const lightAlpha = 0.24 + Math.sin(ratio * Math.PI) * 0.22;
          crestStroke.addColorStop(0, `rgba(116, 130, 158, ${(lightAlpha * 0.45).toFixed(3)})`);
          crestStroke.addColorStop(0.28, `rgba(98, 114, 144, ${(lightAlpha * 0.92).toFixed(3)})`);
          crestStroke.addColorStop(0.55, `rgba(122, 138, 168, ${(lightAlpha * 0.78).toFixed(3)})`);
          crestStroke.addColorStop(0.78, `rgba(88, 104, 134, ${lightAlpha.toFixed(3)})`);
          crestStroke.addColorStop(1, `rgba(116, 130, 158, ${(lightAlpha * 0.4).toFixed(3)})`);
        } else {
          crestStroke.addColorStop(0, 'rgba(255, 255, 255, 0.015)');
          crestStroke.addColorStop(0.32, `rgba(214, 222, 236, ${(centerAlpha * 0.72).toFixed(3)})`);
          crestStroke.addColorStop(0.54, `rgba(255, 255, 255, ${centerAlpha.toFixed(3)})`);
          crestStroke.addColorStop(0.8, `rgba(182, 192, 210, ${(centerAlpha * 0.6).toFixed(3)})`);
          crestStroke.addColorStop(1, 'rgba(255, 255, 255, 0.01)');
        }

        ctx.strokeStyle = crestStroke;
        ctx.lineWidth = isLight ? (r % 3 === 0 ? 1.85 : 1.2) : r % 3 === 0 ? 1.5 : 0.95;
        ctx.stroke();

        // Companion white-silver specular edge in Light Mode for brushed pearl depth
        if (isLight && r % 2 === 0) {
          buildRibbonPath(1.6);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
          ctx.lineWidth = 1.15;
          ctx.stroke();
        }
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastStamp) / 1000));
      lastStamp = now;
      if (!document.hidden && !motionQuery?.matches) {
        time += dt;
        drawFrame(time);
      }
      if (!motionQuery?.matches) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const startOrSettle = () => {
      window.cancelAnimationFrame(rafId);
      resize();
      if (motionQuery?.matches) {
        drawFrame(1.4);
      } else {
        drawFrame(time);
        lastStamp = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleResize = () => {
      resize();
      if (motionQuery?.matches) {
        drawFrame(1.4);
      }
    };

    const handleMotionChange = () => startOrSettle();

    startOrSettle();
    window.addEventListener('resize', handleResize, { passive: true });
    motionQuery?.addEventListener('change', handleMotionChange);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => handleResize())
        : null;
    resizeObserver?.observe(canvas);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      motionQuery?.removeEventListener('change', handleMotionChange);
      resizeObserver?.disconnect();
    };
  }, [theme]);

  const isLight = theme === 'light';

  return (
    <div
      aria-hidden="true"
      className={`${fixed ? 'fixed' : 'absolute'} inset-0 z-0 overflow-hidden pointer-events-none ${
        isLight ? 'bg-[#e8edf5]' : 'bg-black'
      } ${className}`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {/* Subtle monochrome top/bottom vignette scrim for consistent WCAG contrast */}
      <div
        className="absolute inset-0"
        style={{
          background: isLight
            ? 'linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(235,241,249,0) 48%, rgba(214,224,239,0.20) 100%)'
            : 'linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.12) 45%, rgba(0,0,0,0.58) 100%)',
        }}
      />
      {/* SVG fractal grain overlay matching the reference film texture */}
      <div
        className={`absolute inset-0 ${isLight ? 'opacity-[0.018]' : 'opacity-[0.045]'}`}
        style={{ backgroundImage: GRAIN_PATTERN }}
      />
    </div>
  );
}
