import { CanvasTexture, MeshStandardMaterial, SRGBColorSpace, SphereGeometry } from 'three';

function grain(kind: 'felt' | 'walnut' | 'cloth' | 'paper') {
  const canvas = document.createElement('canvas');
  const n = kind === 'felt' ? 512 : kind === 'walnut' ? 256 : 128;
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = 4 * (y * n + x);
      const noise = Math.random() - .5;
      const wave = y + 3 * Math.sin(x / 24 + y / 32) + Math.sin(x / 9);
      const value = kind === 'walnut' ? 188 + 29 * Math.sin(wave * .87) + 18 * Math.sin(wave * 2) + noise * 20
        : kind === 'cloth' ? 229 - ((x + y) % 4 === 0 ? 41 : 0) + noise * 36
        : kind === 'felt' ? 222 + noise * 66 : 248 + noise * 14;
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = value;
      pixels.data[i+3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function makeStudio() {
  const felt = grain('felt'), walnut = grain('walnut'), cloth = grain('cloth'), paper = grain('paper');
  const matte = (color: string, map?: CanvasTexture, roughness = .94, metalness = 0) =>
    new MeshStandardMaterial({ color, map: map ?? null, roughness, metalness });
  const materials = {
    felt: matte('#17605c', felt), wood: matte('#995537', walnut, .57),
    brass: matte('#e0ad61', undefined, .34, .68), paper: matte('#fff3db', paper),
    navy: matte('#39658b', cloth), rust: matte('#bf563b', cloth), buyer: matte('#264452', cloth),
    chair: matte('#20303a', undefined, .78), trim: matte('#496066'),
    hair: matte('#2e2127'), ink: matte('#20171b'), skin: matte('#f2b47e'), bronze: matte('#bc714d'),
  };
  const sphere = new SphereGeometry(1, 32, 22);
  return {
    ...materials, sphere, paperUrl: paper.image.toDataURL(),
    dispose() {
      sphere.dispose();
      Object.values(materials).forEach(m => m.dispose());
      [felt, walnut, cloth, paper].forEach(t => t.dispose());
    },
  };
}
export type Studio = ReturnType<typeof makeStudio>;
