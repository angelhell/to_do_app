import React, { useEffect, useRef } from 'react';

interface ConfettiBurstProps {
  burstKey: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  color: string;
  rotation: number;
  rotationSpeed: number;
  tiltAngle: number;
  tiltSpeed: number;
  shape: 'rect' | 'circle' | 'ribbon';
  alpha: number;
  life: number;
  maxLife: number;
}

const CONFETTI_COLORS = [
  '#2563eb', // Cobalt blue
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#0ea5e9', // Sky
  '#f43f5e', // Rose
  '#8b5cf6', // Violet
];

export const ConfettiBurst: React.FC<ConfettiBurstProps> = ({ burstKey }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (burstKey <= 0) return;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const width = window.innerWidth;
    const height = window.innerHeight;

    const spawnCannon = (originX: number, originY: number, baseAngleDeg: number, count: number) => {
      const shapes: Particle['shape'][] = ['rect', 'rect', 'ribbon', 'circle'];
      for (let i = 0; i < count; i++) {
        const spreadDeg = (Math.random() - 0.5) * 58;
        const angleRad = ((baseAngleDeg + spreadDeg) * Math.PI) / 180;
        const speed = 9 + Math.random() * 11;

        particlesRef.current.push({
          x: originX + (Math.random() - 0.5) * 24,
          y: originY + (Math.random() - 0.5) * 16,
          vx: Math.cos(angleRad) * speed,
          vy: Math.sin(angleRad) * speed,
          width: 6 + Math.random() * 5,
          height: 4 + Math.random() * 6,
          color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
          rotation: Math.random() * Math.PI * 2,
          rotationSpeed: (Math.random() - 0.5) * 0.24,
          tiltAngle: Math.random() * Math.PI * 2,
          tiltSpeed: 0.08 + Math.random() * 0.14,
          shape: shapes[Math.floor(Math.random() * shapes.length)],
          alpha: 1,
          life: 0,
          maxLife: 110 + Math.floor(Math.random() * 45),
        });
      }
    };

    // Dual celebratory bursts from left & right workspace flanks plus a center crown
    spawnCannon(width * 0.22, height * 0.72, -68, 42);
    spawnCannon(width * 0.78, height * 0.72, -112, 42);
    spawnCannon(width * 0.5, height * 0.36, -90, 32);

    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 16.667, 2.5);
      lastTime = now;

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      const active: Particle[] = [];
      for (const p of particlesRef.current) {
        p.life += dt;
        if (p.life >= p.maxLife || p.y > window.innerHeight + 40) {
          continue;
        }

        // Air resistance + gravity
        p.vx *= Math.pow(0.985, dt);
        p.vy = p.vy * Math.pow(0.988, dt) + 0.34 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rotation += p.rotationSpeed * dt;
        p.tiltAngle += p.tiltSpeed * dt;

        const fadeStart = p.maxLife * 0.68;
        p.alpha =
          p.life > fadeStart
            ? Math.max(0, 1 - (p.life - fadeStart) / (p.maxLife - fadeStart))
            : 1;

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);

        // Simulated 3D flutter along local Y axis
        const flutter = Math.cos(p.tiltAngle);
        ctx.scale(1, Math.abs(flutter) < 0.15 ? 0.15 : flutter);
        ctx.fillStyle = p.color;

        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.width * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'ribbon') {
          ctx.fillRect(-p.width * 0.75, -p.height * 0.25, p.width * 1.5, p.height * 0.5);
        } else {
          ctx.fillRect(-p.width / 2, -p.height / 2, p.width, p.height);
        }

        ctx.restore();
        active.push(p);
      }

      particlesRef.current = active;

      if (active.length > 0) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        window.removeEventListener('resize', resize);
      }
    };

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('resize', resize);
    };
  }, [burstKey]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-50"
    />
  );
};
