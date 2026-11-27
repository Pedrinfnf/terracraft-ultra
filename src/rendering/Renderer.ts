import * as THREE from 'three';
import { Chunk } from '../core/Chunk';
import { World } from '../core/World';
import { QualityPreset, RaycastHit } from '../types';
import { buildFluidChunkMesh, buildSolidChunkMesh } from './ChunkMesher';
import {
  createLavaMaterial,
  createSharedFluidUniforms,
  createWaterMaterial,
  SharedFluidUniforms,
} from './FluidShaders';
import { ParticleSystem } from './ParticleSystem';
import { buildProceduralPBRAtlas, PBRAtlasBundle } from './ProceduralTextures';
import { SkySystem } from './SkySystem';

interface ChunkRenderGroup {
  opaqueMesh: THREE.Mesh | null;
  transparentMesh: THREE.Mesh | null;
  waterMesh: THREE.Mesh | null;
  lavaMesh: THREE.Mesh | null;
}

export interface QualityConfig {
  renderRadius: number;
  maxPixelRatio: number;
  fogNear: number;
  fogFar: number;
  fluidBudget: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  low: { renderRadius: 3, maxPixelRatio: 1.0, fogNear: 28, fogFar: 58, fluidBudget: 1200 },
  medium: { renderRadius: 4, maxPixelRatio: 1.5, fogNear: 38, fogFar: 78, fluidBudget: 2000 },
  high: { renderRadius: 5, maxPixelRatio: 2.0, fogNear: 48, fogFar: 98, fluidBudget: 2800 },
  ultra: { renderRadius: 6, maxPixelRatio: 2.0, fogNear: 58, fogFar: 118, fluidBudget: 3600 },
};

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly fog: THREE.Fog;
  readonly sky: SkySystem;
  readonly particles: ParticleSystem;
  readonly fluidUniforms: SharedFluidUniforms;

  private readonly pbrAtlas: PBRAtlasBundle;
  private readonly opaqueMat: THREE.MeshStandardMaterial;
  private readonly transparentMat: THREE.MeshStandardMaterial;
  private readonly waterMat: THREE.ShaderMaterial;
  private readonly lavaMat: THREE.ShaderMaterial;
  private readonly chunkMeshes = new Map<string, ChunkRenderGroup>();
  private readonly targetWireframe: THREE.LineSegments;
  private quality: QualityPreset;

  constructor(canvas: HTMLCanvasElement, quality: QualityPreset) {
    this.quality = quality;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    const cfg = QUALITY_PRESETS[quality];
    this.fog = new THREE.Fog('#9dd2f4', cfg.fogNear, cfg.fogFar);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(
      72,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.08,
      360
    );

    // Synthesize high-res 128x128 procedural PBR atlas
    this.pbrAtlas = buildProceduralPBRAtlas(2026);
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.pbrAtlas.albedoMap.anisotropy = maxAniso;
    this.pbrAtlas.normalMap.anisotropy = maxAniso;

    this.opaqueMat = new THREE.MeshStandardMaterial({
      map: this.pbrAtlas.albedoMap,
      normalMap: this.pbrAtlas.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.pbrAtlas.roughnessMap,
      roughness: 0.92,
      metalness: 0.06,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: this.pbrAtlas.emissiveMap,
      emissiveIntensity: 1.4,
      vertexColors: true,
    });

    this.transparentMat = new THREE.MeshStandardMaterial({
      map: this.pbrAtlas.albedoMap,
      normalMap: this.pbrAtlas.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: this.pbrAtlas.roughnessMap,
      roughness: 0.45,
      metalness: 0.05,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.14,
      side: THREE.DoubleSide,
    });

    this.fluidUniforms = createSharedFluidUniforms();
    this.waterMat = createWaterMaterial(this.fluidUniforms);
    this.lavaMat = createLavaMaterial(this.fluidUniforms);

    this.sky = new SkySystem(this.scene, quality);
    this.particles = new ParticleSystem(this.scene);

    // Subtle crisp wireframe outline for hovered block
    const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
    });
    this.targetWireframe = new THREE.LineSegments(boxEdges, lineMat);
    this.targetWireframe.visible = false;
    this.scene.add(this.targetWireframe);

    this.applyQuality(quality);
    this.resize();
  }

  getQualityConfig(): QualityConfig {
    return QUALITY_PRESETS[this.quality];
  }

  applyQuality(quality: QualityPreset): void {
    this.quality = quality;
    const cfg = QUALITY_PRESETS[quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio));
    this.renderer.shadowMap.enabled = quality !== 'low';
    this.fog.near = cfg.fogNear;
    this.fog.far = cfg.fogFar;
    this.sky.configureShadows(quality);

    // Update cast/receive shadow flags on existing solid chunk meshes
    const shadows = quality !== 'low';
    for (const grp of this.chunkMeshes.values()) {
      if (grp.opaqueMesh) {
        grp.opaqueMesh.castShadow = shadows;
        grp.opaqueMesh.receiveShadow = shadows;
      }
    }
  }

  resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  updateTargetBox(hit: RaycastHit | null): void {
    if (!hit) {
      this.targetWireframe.visible = false;
      return;
    }
    this.targetWireframe.visible = true;
    this.targetWireframe.position.set(hit.bx + 0.5, hit.by + 0.5, hit.bz + 0.5);
  }

  rebuildChunkSolid(world: World, chunk: Chunk): void {
    const grp = this.getOrCreateGroup(chunk.key);
    const built = buildSolidChunkMesh(world, chunk);
    const shadows = this.quality !== 'low';

    this.replaceMesh(grp, 'opaqueMesh', built.opaque, this.opaqueMat, shadows, shadows, 0);
    this.replaceMesh(grp, 'transparentMesh', built.transparent, this.transparentMat, false, shadows, 1);
    chunk.dirtySolid = false;
  }

  rebuildChunkFluid(world: World, chunk: Chunk): void {
    const grp = this.getOrCreateGroup(chunk.key);
    const built = buildFluidChunkMesh(world, chunk);

    this.replaceMesh(grp, 'lavaMesh', built.lava, this.lavaMat, false, false, 2);
    this.replaceMesh(grp, 'waterMesh', built.water, this.waterMat, false, false, 3);
    chunk.dirtyFluid = false;
  }

  removeChunkMeshes(chunkKey: string): void {
    const grp = this.chunkMeshes.get(chunkKey);
    if (!grp) return;
    this.disposeMesh(grp.opaqueMesh);
    this.disposeMesh(grp.transparentMesh);
    this.disposeMesh(grp.waterMesh);
    this.disposeMesh(grp.lavaMesh);
    this.chunkMeshes.delete(chunkKey);
  }

  clearAllChunks(): void {
    for (const key of Array.from(this.chunkMeshes.keys())) {
      this.removeChunkMeshes(key);
    }
  }

  /**
   * Applies underwater blue depth fog or blazing crimson-orange under-lava fog.
   */
  applyImmersionFog(immersion: 'none' | 'water' | 'lava'): void {
    const cfg = QUALITY_PRESETS[this.quality];
    if (immersion === 'water') {
      this.fog.color.set('#0b5678');
      this.fog.near = 2;
      this.fog.far = 26;
    } else if (immersion === 'lava') {
      this.fog.color.set('#b82a04');
      this.fog.near = 0.5;
      this.fog.far = 9;
    } else {
      this.fog.near = cfg.fogNear;
      this.fog.far = cfg.fogFar;
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  private getOrCreateGroup(key: string): ChunkRenderGroup {
    let grp = this.chunkMeshes.get(key);
    if (!grp) {
      grp = { opaqueMesh: null, transparentMesh: null, waterMesh: null, lavaMesh: null };
      this.chunkMeshes.set(key, grp);
    }
    return grp;
  }

  private replaceMesh(
    grp: ChunkRenderGroup,
    slot: keyof ChunkRenderGroup,
    geom: THREE.BufferGeometry | null,
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    renderOrder: number
  ): void {
    const existing = grp[slot];
    if (existing) {
      this.scene.remove(existing);
      existing.geometry.dispose();
      grp[slot] = null;
    }
    if (geom) {
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.renderOrder = renderOrder;
      this.scene.add(mesh);
      grp[slot] = mesh;
    }
  }

  private disposeMesh(mesh: THREE.Mesh | null): void {
    if (!mesh) return;
    this.scene.remove(mesh);
    mesh.geometry.dispose();
  }

  dispose(): void {
    this.clearAllChunks();
    this.sky.dispose();
    this.particles.dispose();
    this.pbrAtlas.dispose();
    this.opaqueMat.dispose();
    this.transparentMat.dispose();
    this.waterMat.dispose();
    this.lavaMat.dispose();
    this.targetWireframe.geometry.dispose();
    (this.targetWireframe.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
