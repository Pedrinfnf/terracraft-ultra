import * as THREE from 'three';
import { getBlockDef, isBlockSolid } from '../core/Blocks';
import { World } from '../core/World';
import { CHUNK_HEIGHT, InputState, SoundGroup } from '../types';

const PLAYER_RADIUS = 0.3;
const PLAYER_HEIGHT = 1.72;
const EYE_HEIGHT_STAND = 1.54;
const EYE_HEIGHT_CROUCH = 1.26;
const GRAVITY = 24.0;
const JUMP_SPEED = 8.4;
const WALK_SPEED = 4.9;
const SPRINT_SPEED = 7.6;
const FLY_SPEED = 11.5;

export interface PlayerStepEvents {
  splashed: boolean;
  steppedSound: SoundGroup | null;
}

export class PlayerController {
  readonly position = new THREE.Vector3(0.5, 27.2, 21.5);
  readonly velocity = new THREE.Vector3();

  yaw = 0; // radians, 0 faces -Z
  pitch = -0.18;
  onGround = false;
  flying = false;
  inWater = false;
  inLava = false;
  eyeImmersion: 'none' | 'water' | 'lava' = 'none';

  private bobPhase = 0;
  private stepAccum = 0;
  private wasInWater = false;
  private currentEyeHeight = EYE_HEIGHT_STAND;

  getEyePosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(this.position.x, this.position.y + this.currentEyeHeight, this.position.z);
  }

  getForwardVector(target = new THREE.Vector3()): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return target.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  /**
   * Returns true if placing a solid block at (bx, by, bz) would intersect the player's body AABB.
   */
  overlapsBlock(bx: number, by: number, bz: number): boolean {
    const minX = this.position.x - PLAYER_RADIUS;
    const maxX = this.position.x + PLAYER_RADIUS;
    const minY = this.position.y;
    const maxY = this.position.y + PLAYER_HEIGHT;
    const minZ = this.position.z - PLAYER_RADIUS;
    const maxZ = this.position.z + PLAYER_RADIUS;

    return (
      maxX > bx &&
      minX < bx + 1 &&
      maxY > by &&
      minY < by + 1 &&
      maxZ > bz &&
      minZ < bz + 1
    );
  }

  update(
    dt: number,
    input: InputState,
    world: World,
    camera: THREE.PerspectiveCamera,
    sensitivity: number
  ): PlayerStepEvents {
    const events: PlayerStepEvents = { splashed: false, steppedSound: null };

    // 1. Apply look deltas
    this.yaw -= input.lookDeltaX * sensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - input.lookDeltaY * sensitivity,
      -Math.PI * 0.49,
      Math.PI * 0.49
    );

    // 2. Sample fluid state at feet, waist, and eye level
    const feetFluid = world.sampleFluid(this.position.x, this.position.y + 0.18, this.position.z);
    const waistFluid = world.sampleFluid(this.position.x, this.position.y + 0.9, this.position.z);
    const eyeFluid = world.sampleFluid(
      this.position.x,
      this.position.y + (input.crouch ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND),
      this.position.z
    );

    const waterAmount = Math.max(feetFluid.water, waistFluid.water);
    const lavaAmount = Math.max(feetFluid.lava, waistFluid.lava);
    this.inWater = waterAmount > 0.14;
    this.inLava = lavaAmount > 0.14;

    if (eyeFluid.lava > 0.25) this.eyeImmersion = 'lava';
    else if (eyeFluid.water > 0.25) this.eyeImmersion = 'water';
    else this.eyeImmersion = 'none';

    if (this.inWater && !this.wasInWater && this.velocity.y < -2.2) {
      events.splashed = true;
    }
    this.wasInWater = this.inWater;

    // 3. Compute desired horizontal direction in XZ plane
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let moveX = fwdX * input.forward + rightX * input.strafe;
    let moveZ = fwdZ * input.forward + rightZ * input.strafe;
    const moveMag = Math.hypot(moveX, moveZ);
    if (moveMag > 1) {
      moveX /= moveMag;
      moveZ /= moveMag;
    }

    if (this.flying) {
      const speed = input.sprint ? FLY_SPEED * 1.55 : FLY_SPEED;
      const targetVx = moveX * speed;
      const targetVz = moveZ * speed;
      const targetVy = (input.jump ? 1 : 0) * speed - (input.crouch ? 1 : 0) * speed;
      const blend = Math.min(1, dt * 10);
      this.velocity.x += (targetVx - this.velocity.x) * blend;
      this.velocity.y += (targetVy - this.velocity.y) * blend;
      this.velocity.z += (targetVz - this.velocity.z) * blend;
    } else if (this.inWater) {
      // Real swimming physics: buoyancy + hydrodynamic drag + downstream current force!
      const swimSpeed = input.sprint ? 4.4 : 3.2;
      const currentX = (feetFluid.flowX + waistFluid.flowX) * 2.2;
      const currentY = (feetFluid.flowY + waistFluid.flowY) * 1.5;
      const currentZ = (feetFluid.flowZ + waistFluid.flowZ) * 2.2;

      const accel = Math.min(1, dt * 6.5);
      this.velocity.x += (moveX * swimSpeed + currentX - this.velocity.x) * accel;
      this.velocity.z += (moveZ * swimSpeed + currentZ - this.velocity.z) * accel;

      if (input.jump) {
        // Archimedes buoyancy + climb-out hop at water edge
        this.velocity.y = Math.min(5.2, this.velocity.y + 18.0 * dt);
      } else if (input.crouch) {
        this.velocity.y = Math.max(-4.0, this.velocity.y - 12.0 * dt);
      } else {
        // Gentle sinking / floating equilibrium plus waterfall pull
        this.velocity.y += (-3.4 + currentY - this.velocity.y * 2.4) * dt;
      }
    } else if (this.inLava) {
      // Heavy viscous molten magma drag + slow buoyancy
      const lavaSpeed = 1.65;
      const currentX = (feetFluid.flowX + waistFluid.flowX) * 1.1;
      const currentZ = (feetFluid.flowZ + waistFluid.flowZ) * 1.1;
      const accel = Math.min(1, dt * 4.5);
      this.velocity.x += (moveX * lavaSpeed + currentX - this.velocity.x) * accel;
      this.velocity.z += (moveZ * lavaSpeed + currentZ - this.velocity.z) * accel;

      if (input.jump) {
        this.velocity.y = Math.min(3.6, this.velocity.y + 12.0 * dt);
      } else {
        this.velocity.y += (-2.2 - this.velocity.y * 3.8) * dt;
      }
    } else {
      // Crisp grounded / airborne movement
      const baseSpeed = input.crouch
        ? WALK_SPEED * 0.55
        : input.sprint
          ? SPRINT_SPEED
          : WALK_SPEED;
      const accel = this.onGround ? Math.min(1, dt * 16) : Math.min(1, dt * 4.2);
      this.velocity.x += (moveX * baseSpeed - this.velocity.x) * accel;
      this.velocity.z += (moveZ * baseSpeed - this.velocity.z) * accel;

      if (this.onGround && input.jump) {
        this.velocity.y = JUMP_SPEED;
        this.onGround = false;
      }

      this.velocity.y = Math.max(-36, this.velocity.y - GRAVITY * dt);
    }

    // 4. Swept axis-separated AABB collision against solid blocks
    this.moveAxis('x', this.velocity.x * dt, world, input.crouch && this.onGround && !this.flying);
    this.moveAxis('z', this.velocity.z * dt, world, input.crouch && this.onGround && !this.flying);
    this.moveAxis('y', this.velocity.y * dt, world, false);

    // Safety floor clamp
    if (this.position.y < 1.2) {
      this.position.y = 1.2;
      this.velocity.y = Math.max(0, this.velocity.y);
      this.onGround = true;
    } else if (this.position.y > CHUNK_HEIGHT + 28) {
      this.position.y = CHUNK_HEIGHT + 28;
      this.velocity.y = Math.min(0, this.velocity.y);
    }

    // 5. Realistic subtle camera bobbing & material-matched footstep audio cadence
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    let bobY = 0;
    if (this.onGround && !this.flying && !this.inWater && horizSpeed > 0.4) {
      const freq = input.sprint ? 11.5 : 8.5;
      this.bobPhase += dt * freq;
      bobY = Math.sin(this.bobPhase) * (input.sprint ? 0.055 : 0.036);

      this.stepAccum += horizSpeed * dt;
      if (this.stepAccum >= 2.15) {
        this.stepAccum = 0;
        const underBlock = world.getBlock(
          Math.floor(this.position.x),
          Math.floor(this.position.y - 0.15),
          Math.floor(this.position.z)
        );
        events.steppedSound = getBlockDef(underBlock).soundGroup;
      }
    } else {
      this.bobPhase = 0;
      this.stepAccum = 1.5;
    }

    // 6. Sync Three.js camera transform
    const eyeH = input.crouch && !this.flying ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND;
    this.currentEyeHeight = eyeH;
    camera.position.set(this.position.x, this.position.y + eyeH + bobY, this.position.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw;
    camera.rotation.x = this.pitch;
    camera.rotation.z = 0;

    return events;
  }

  private moveAxis(axis: 'x' | 'y' | 'z', delta: number, world: World, preventLedgeFall: boolean): void {
    if (Math.abs(delta) < 1e-7) return;

    const prevX = this.position.x;
    const prevZ = this.position.z;

    this.position[axis] += delta;

    // Crouch edge-guard (prevents falling off bridges/cliffs while sneaking)
    if (preventLedgeFall && axis !== 'y') {
      const belowY = Math.floor(this.position.y - 0.08);
      if (!this.hasSolidSupportAt(this.position.x, belowY, this.position.z, world)) {
        this.position.x = prevX;
        this.position.z = prevZ;
        this.velocity[axis] = 0;
        return;
      }
    }

    const minX = Math.floor(this.position.x - PLAYER_RADIUS);
    const maxX = Math.floor(this.position.x + PLAYER_RADIUS);
    const minY = Math.floor(this.position.y);
    const maxY = Math.floor(this.position.y + PLAYER_HEIGHT - 0.01);
    const minZ = Math.floor(this.position.z - PLAYER_RADIUS);
    const maxZ = Math.floor(this.position.z + PLAYER_RADIUS);

    if (axis === 'y') {
      this.onGround = false;
    }

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (!isBlockSolid(world.getBlock(x, y, z))) continue;

          if (axis === 'x') {
            if (delta > 0) this.position.x = x - PLAYER_RADIUS - 0.001;
            else this.position.x = x + 1 + PLAYER_RADIUS + 0.001;
            this.velocity.x = 0;
            return;
          } else if (axis === 'z') {
            if (delta > 0) this.position.z = z - PLAYER_RADIUS - 0.001;
            else this.position.z = z + 1 + PLAYER_RADIUS + 0.001;
            this.velocity.z = 0;
            return;
          } else {
            if (delta > 0) {
              this.position.y = y - PLAYER_HEIGHT - 0.001;
              this.velocity.y = 0;
            } else {
              this.position.y = y + 1 + 0.001;
              this.velocity.y = 0;
              this.onGround = true;
            }
            return;
          }
        }
      }
    }
  }

  private hasSolidSupportAt(px: number, by: number, pz: number, world: World): boolean {
    const minX = Math.floor(px - PLAYER_RADIUS);
    const maxX = Math.floor(px + PLAYER_RADIUS);
    const minZ = Math.floor(pz - PLAYER_RADIUS);
    const maxZ = Math.floor(pz + PLAYER_RADIUS);
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        if (isBlockSolid(world.getBlock(x, by, z))) return true;
      }
    }
    return false;
  }
}
