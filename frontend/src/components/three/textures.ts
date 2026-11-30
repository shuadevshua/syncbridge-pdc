import * as THREE from 'three';

/**
 * Generates a live-updating terminal screen texture for the 3D Client Devices
 * reflecting the currently selected workload, parameter, client burst size, and status.
 */
export function createClientScreenTexture(
  deviceTitle: string,
  payloadLine: string,
  statusLine: string,
  verified: boolean
): THREE.CanvasTexture {
  const w = 512;
  const h = 320;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // High-contrast crisp obsidian display (looks sharp in BOTH dark & light studio modes!)
    ctx.fillStyle = '#09090d';
    ctx.fillRect(0, 0, w, h);

    // Top terminal chrome
    ctx.fillStyle = '#15151d';
    ctx.fillRect(0, 0, w, 42);
    ctx.fillStyle = verified ? '#34D399' : '#D4AF37';
    ctx.fillRect(0, 40, w, 2.5);

    const dots = ['#E5BE52', '#D4D4D8', '#52525B'];
    dots.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(24 + i * 18, 21, 5, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = '#FAF0C8';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(deviceTitle, 84, 26);

    // Real TCP protocol & selected job payload
    ctx.fillStyle = '#A1A1AA';
    ctx.font = '14px monospace';
    ctx.fillText('> TCP 127.0.0.1:65432 [4B-LEN JSON]', 20, 76);

    ctx.fillStyle = '#F5D67B';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(payloadLine, 20, 112);

    ctx.fillStyle = verified ? '#34D399' : '#E4E4E7';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`> ${statusLine}`, 20, 148);

    // Crisp telemetry bar readout
    const bars = [0.62, 0.88, 0.56, 0.94, 0.72, 0.85, 0.64, 0.96, 0.8, 0.86, 0.7, 0.92];
    bars.forEach((b, idx) => {
      const bx = 22 + idx * 39;
      const bh = Math.round(b * 82);
      ctx.fillStyle = verified
        ? idx % 2 === 0
          ? '#34D399'
          : '#E5BE52'
        : idx % 3 === 0
          ? '#E5BE52'
          : '#D4D4D8';
      ctx.fillRect(bx, 290 - bh, 23, bh);
    });

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a realistic brushed-steel enterprise rack-mount Server faceplate texture.
 */
export function createServerFaceplateTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#121217');
    grad.addColorStop(0.5, '#1e1e26');
    grad.addColorStop(1, '#111116');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(244, 244, 245, 0.28)';
    ctx.fillRect(0, 0, w, 3);
    ctx.fillStyle = 'rgba(212, 175, 55, 0.5)';
    ctx.fillRect(0, h - 3, w, 3);

    // Ventilation louver grille
    ctx.fillStyle = '#060608';
    for (let col = 0; col < 10; col++) {
      for (let row = 0; row < 4; row++) {
        ctx.fillRect(36 + col * 24, 22 + row * 22, 16, 12);
      }
    }

    // Drive bay / interface panel
    ctx.strokeStyle = 'rgba(212, 212, 216, 0.34)';
    ctx.lineWidth = 2;
    ctx.strokeRect(292, 20, 120, 88);

    ctx.fillStyle = '#F5D67B';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('TCP :65432', 306, 52);
    ctx.fillStyle = '#D4D4D8';
    ctx.font = '11px monospace';
    ctx.fillText('MASTER IO', 306, 76);

    for (let p = 0; p < 3; p++) {
      ctx.fillStyle = '#050507';
      ctx.fillRect(428 + p * 22, 42, 16, 20);
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(428 + p * 22, 42, 16, 20);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an adaptive architectural drafting grid for Dark (Obsidian) & Light (Alabaster) modes.
 */
export function createLabFloorGridTexture(isLight: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Hairline minor grid
    ctx.strokeStyle = isLight ? 'rgba(24, 24, 32, 0.12)' : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    const step = 32;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    // Major burnished gold architectural axes
    ctx.strokeStyle = isLight ? 'rgba(166, 124, 35, 0.34)' : 'rgba(212, 175, 55, 0.24)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= size; i += 128) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.14,
      size / 2,
      size / 2,
      size * 0.5
    );
    mask.addColorStop(0, 'rgba(255,255,255,1)');
    mask.addColorStop(0.7, 'rgba(255,255,255,0.65)');
    mask.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
