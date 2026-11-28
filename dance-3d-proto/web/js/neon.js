// «Неон»: тёмное тело, светящийся край (френель) и контур (раздутая изнанка) — дальше свечение даёт bloom.
import * as THREE from '../vendor/three.module.js';

export const PALETTE = { m: { main: 0x2aa8ff, accent: 0xffd23c }, f: { main: 0xff4fb5, accent: 0x22f0d2 } };
const key = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function rimMaterial(color) {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.10), roughness: 0.45, metalness: 0.3,
    emissive: new THREE.Color(color), emissiveIntensity: 0.10, skinning: true });
  m.onBeforeCompile = sh => {
    sh.uniforms.rimColor = { value: new THREE.Color(color) };
    sh.fragmentShader = 'uniform vec3 rimColor;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
      'float rimF = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));\n gl_FragColor.rgb += rimColor * (pow(rimF, 2.4) * 1.5);\n#include <dithering_fragment>');
  };
  return m;
}
function hullMaterial(color, width) {
  const m = new THREE.MeshLambertMaterial({ color: 0x000000, emissive: new THREE.Color(color), side: THREE.BackSide, skinning: true });
  m.userData.width = { value: width };
  m.onBeforeCompile = sh => {
    sh.uniforms.outlineW = m.userData.width;
    sh.vertexShader = 'uniform float outlineW;\n' + sh.vertexShader.replace('#include <skinning_vertex>',
      '#include <skinning_vertex>\n transformed += normalize(objectNormal) * outlineW;');
  };
  return m;
}

/** Готовит у модели два набора материалов: обычный и неоновый (+ контур). setNeon(on) переключает. */
export class NeonSkin {
  constructor(model, accentNames, gender = 'm') {
    this.items = []; const pal = PALETTE[gender] || PALETTE.m;
    const meshes = []; model.traverse(o => { if (o.isSkinnedMesh || o.isMesh) meshes.push(o); });
    for (const mesh of meshes) {
      mesh.frustumCulled = false; mesh.castShadow = true;
      const accent = accentNames.some(a => key(mesh.name).includes(key(a)) || key(mesh.material && mesh.material.name).includes(key(a)));
      const c = accent ? pal.accent : pal.main;
      const s = new THREE.Vector3(); mesh.getWorldScale(s);
      const hull = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, hullMaterial(c, 0.012 / s.x)) : new THREE.Mesh(mesh.geometry, hullMaterial(c, 0.012 / s.x));
      if (mesh.isSkinnedMesh) { hull.bind(mesh.skeleton, mesh.bindMatrix); hull.bindMode = mesh.bindMode; }
      hull.frustumCulled = false; hull.visible = false; hull.position.copy(mesh.position); hull.quaternion.copy(mesh.quaternion); hull.scale.copy(mesh.scale);
      mesh.parent.add(hull);
      this.items.push({ mesh, orig: mesh.material, neon: rimMaterial(c), hull });
    }
  }
  setNeon(on) { for (const it of this.items) { it.mesh.material = on ? it.neon : it.orig; it.hull.visible = on; } }
  setOpacity(a) {
    if (a === this.alpha) return; this.alpha = a;
    for (const it of this.items) for (const m of [it.orig, it.neon, it.hull.material]) { m.transparent = a < 1; m.opacity = a; m.depthWrite = a >= 1; }
  }
  dispose() { for (const it of this.items) { it.orig.dispose(); it.neon.dispose(); it.hull.material.dispose(); } }
}