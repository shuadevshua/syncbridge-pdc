import React, { Component, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  ContactShadows,
  Environment,
  Html,
  Lightformer,
  OrbitControls,
} from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  WORKLOAD_CATALOG,
  type BenchmarkPhase,
  type MethodologyLayerId,
  type ServerType,
  type TabId,
  type ThemeMode,
  type WorkloadJob,
} from '../../types/pdc';
import {
  createClientScreenTexture,
  createLabFloorGridTexture,
  createServerFaceplateTexture,
} from './textures';

export interface InspectedClientSignal {
  clientId: number;
  serverType: ServerType;
  workers: number;
}

export type CameraPreset = 'iso' | 'front' | 'top' | 'exploded';

export interface CameraCommand {
  preset: CameraPreset;
  nonce: number;
}

export interface ZoomCommand {
  delta: number;
  nonce: number;
}

export interface ComputeCore3DProps {
  theme: ThemeMode;
  introActive: boolean;
  activeTab: TabId;
  overviewSlide: 0 | 1 | 2;
  job: WorkloadJob;
  paramValue: number;
  serverType: ServerType;
  activeWorkers: number;
  physicalCores: number;
  clientCount: number;
  phase: BenchmarkPhase;
  verifiedPulseKey: number;
  inspectedClient: InspectedClientSignal | null;
  selectedLayer: MethodologyLayerId | null;
  onSelectLayer?: (layer: MethodologyLayerId) => void;
  autoRotate: boolean;
  simPaused: boolean;
  simSpeed: number;
  cameraCommand: CameraCommand;
  zoomCommand: ZoomCommand;
  selectedWorker: number | null;
  onSelectWorker?: (workerIdx: number | null) => void;
}

const TOTAL_WORKERS = 8;
const CLIENT_LANE_COUNT = 3;
const REQ_PER_CLIENT_LANE = 5;
const REQ_PER_WORKER_LANE = 3;
const HOL_QUEUE_COUNT = 12;

const CLIENT_ANCHORS: Array<[number, number, number]> = [
  [-2.62, 1.32, -0.2],
  [-2.68, 0.02, 0.12],
  [-2.58, -1.25, 0.32],
];

const MASTER_LEFT_PORT = new THREE.Vector3(-0.74, 0.0, 0.0);
const MASTER_RIGHT_PORT = new THREE.Vector3(0.74, 0.0, 0.0);

const WORKER_POSITIONS: Array<[number, number, number]> = [
  [2.28, 1.24, 0.44],
  [2.28, 0.41, 0.44],
  [2.28, -0.41, 0.44],
  [2.28, -1.24, 0.44],
  [3.04, 1.24, -0.44],
  [3.04, 0.41, -0.44],
  [3.04, -0.41, -0.44],
  [3.04, -1.24, -0.44],
];

// Pre-allocated color constants & shared static geometries/materials (ZERO GC churn & minimal GPU draw setup!)
const COL_EMERALD = new THREE.Color('#34D399');
const COL_EMERALD_CABLE = new THREE.Color('#10B981');
const COL_RUBY = new THREE.Color('#E11D48');
const COL_RUBY_BRIGHT = new THREE.Color('#F43F5E');
const COL_RUBY_DEEP = new THREE.Color('#BE123C');
const COL_GOLD = new THREE.Color('#D4AF37');
const COL_GOLD_BRIGHT = new THREE.Color('#E5BE52');
const COL_GOLD_DEEP = new THREE.Color('#C89B2B');
const COL_CHAMPAGNE = new THREE.Color('#FAF0C8');
const COL_WHITE = new THREE.Color('#FFFFFF');
const COL_IDLE_LED = new THREE.Color('#27272a');
const COL_IDLE_DARK = new THREE.Color('#18181b');
const COL_IDLE_LIGHT = new THREE.Color('#71717a');

const SHARED_FAN_RING_GEO = new THREE.TorusGeometry(0.2, 0.022, 8, 20);
const SHARED_FAN_HUB_GEO = new THREE.CylinderGeometry(0.055, 0.055, 0.04, 10);
const SHARED_FAN_BLADE_GEO = new THREE.BoxGeometry(0.13, 0.042, 0.014);
const SHARED_BLADE_BODY_GEO = new THREE.BoxGeometry(0.78, 0.62, 0.78);
const SHARED_BLADE_RAIL_GEO = new THREE.BoxGeometry(0.81, 0.04, 0.8);
const SHARED_BLADE_CPU_GEO = new THREE.BoxGeometry(0.38, 0.07, 0.38);
const SHARED_BLADE_BAR_BG_GEO = new THREE.BoxGeometry(0.22, 0.05, 0.02);
const SHARED_BLADE_BAR_FG_GEO = new THREE.BoxGeometry(0.2, 0.036, 0.018);
const SHARED_BLADE_HANDLE_GEO = new THREE.BoxGeometry(0.18, 0.045, 0.045);

const SHARED_MAT_CHASSIS = new THREE.MeshStandardMaterial({ color: '#131319', metalness: 0.88, roughness: 0.24 });
const SHARED_MAT_SILVER = new THREE.MeshStandardMaterial({ color: '#d4d4d8', metalness: 0.94, roughness: 0.16 });
const SHARED_MAT_SILVER_BRIGHT = new THREE.MeshStandardMaterial({ color: '#e4e4e7', metalness: 0.85, roughness: 0.22 });
const SHARED_MAT_RING = new THREE.MeshStandardMaterial({ color: '#a1a1aa', metalness: 0.94, roughness: 0.18 });
const SHARED_MAT_GOLD = new THREE.MeshStandardMaterial({ color: '#D4AF37', metalness: 0.94, roughness: 0.16 });
const SHARED_MAT_DARK_INSET = new THREE.MeshStandardMaterial({ color: '#09090d' });
const SHARED_MAT_SCREEN_BEZEL = new THREE.MeshStandardMaterial({ color: '#14141b', metalness: 0.88, roughness: 0.22 });
const SHARED_MAT_GOLD_BEZEL = new THREE.MeshStandardMaterial({ color: '#C89B2B', metalness: 0.94, roughness: 0.18 });
const SHARED_MAT_KEYBOARD = new THREE.MeshStandardMaterial({ color: '#18181f', metalness: 0.78, roughness: 0.32 });

const CURVE_SAMPLES = 64;

interface SampledCurve {
  points: THREE.Vector3[];
  tangents: THREE.Vector3[];
}

function sampleCurveLUT(curve: THREE.CatmullRomCurve3): SampledCurve {
  const points: THREE.Vector3[] = new Array(CURVE_SAMPLES);
  const tangents: THREE.Vector3[] = new Array(CURVE_SAMPLES);
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    const u = i / (CURVE_SAMPLES - 1);
    points[i] = curve.getPointAt(u);
    tangents[i] = curve.getTangentAt(u);
  }
  return { points, tangents };
}

function readCurveLUT(lut: SampledCurve, u: number, outPos: THREE.Vector3, outTan?: THREE.Vector3) {
  const scaled = u * (CURVE_SAMPLES - 1);
  const i0 = Math.floor(scaled) % CURVE_SAMPLES;
  const i1 = Math.min(CURVE_SAMPLES - 1, i0 + 1);
  const frac = scaled - Math.floor(scaled);
  outPos.lerpVectors(lut.points[i0], lut.points[i1], frac);
  if (outTan) outTan.copy(lut.tangents[i0]);
}

const StudioEnvironment = React.memo(function StudioEnvironment({ isLight }: { isLight: boolean }) {
  return (
    <Environment resolution={128} frames={1}>
      <Lightformer
        form="rect"
        intensity={isLight ? 4.2 : 3.2}
        color="#ffffff"
        scale={[14, 6, 1]}
        position={[0, 9, 6]}
        rotation={[Math.PI / 3, 0, 0]}
      />
      <Lightformer
        form="rect"
        intensity={isLight ? 3.0 : 2.6}
        color="#F5D67B"
        scale={[8, 6, 1]}
        position={[-8, 3, 2]}
        rotation={[0, Math.PI / 2, 0]}
      />
      <Lightformer
        form="rect"
        intensity={isLight ? 3.2 : 2.4}
        color="#F4F4F5"
        scale={[8, 6, 1]}
        position={[8, 3, 2]}
        rotation={[0, -Math.PI / 2, 0]}
      />
    </Environment>
  );
});

// ---------------------------------------------------------------------------
// REAL 3D CLIENT DEVICES (With Live-Updating Workload & Verification Screens!)
// ---------------------------------------------------------------------------
const ClientDeviceFleet = React.memo(function ClientDeviceFleet({
  job,
  paramValue,
  clientCount,
  phase,
  isExecuting,
  isBottlenecked,
  barrierFlashRef,
  verifiedWaveRef,
  inspectedDeviceIdx,
  selected,
  onSelect,
}: {
  job: WorkloadJob;
  paramValue: number;
  clientCount: number;
  phase: BenchmarkPhase;
  isExecuting: boolean;
  isBottlenecked: boolean;
  barrierFlashRef: React.MutableRefObject<number>;
  verifiedWaveRef: React.MutableRefObject<number>;
  inspectedDeviceIdx: number | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const meta = WORKLOAD_CATALOG[job];
  const payloadStr = `{"job":"${job}","${meta.paramName}":${paramValue}}`;
  const verified = phase === 'verified';
  const statusStr = verified
    ? `PASSED ${clientCount}/${clientCount} (100%)`
    : isExecuting
      ? `EXECUTING BURST N=${clientCount}...`
      : `BARRIER READY · N=${clientCount}`;

  const phoneTex = useMemo(
    () => createClientScreenTexture('MOBILE CLIENT', payloadStr, statusStr, verified),
    [payloadStr, statusStr, verified]
  );
  const laptopTex = useMemo(
    () => createClientScreenTexture('LAPTOP CLIENT', payloadStr, statusStr, verified),
    [payloadStr, statusStr, verified]
  );
  const desktopTex = useMemo(
    () => createClientScreenTexture('WORKSTATION', payloadStr, statusStr, verified),
    [payloadStr, statusStr, verified]
  );

  useEffect(() => {
    return () => {
      phoneTex.dispose();
      laptopTex.dispose();
      desktopTex.dispose();
    };
  }, [phoneTex, laptopTex, desktopTex]);

  const statusMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const barrierBarRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const flash = barrierFlashRef.current;
    const vPulse = verifiedWaveRef.current;

    statusMatRefs.current.forEach((mat, i) => {
      if (!mat) return;
      if (vPulse > 0.15) {
        mat.emissive.copy(COL_EMERALD);
        mat.emissiveIntensity = 2.4;
      } else if (inspectedDeviceIdx === i) {
        mat.emissive.copy(COL_EMERALD);
        mat.emissiveIntensity = 2.6;
      } else if (flash > 0.15) {
        mat.emissive.copy(COL_WHITE);
        mat.emissiveIntensity = 2.6;
      } else if (isBottlenecked && isExecuting) {
        mat.emissive.copy(COL_RUBY_BRIGHT);
        mat.emissiveIntensity = 1.6 + Math.sin(t * 7 + i) * 0.4;
      } else {
        mat.emissive.copy(COL_GOLD_BRIGHT);
        mat.emissiveIntensity = isExecuting ? 1.8 + Math.sin(t * 6 + i) * 0.35 : 0.9;
      }
    });

    if (barrierBarRef.current) {
      const bm = barrierBarRef.current.material as THREE.MeshStandardMaterial;
      if (flash > 0.1) {
        bm.emissive.copy(COL_WHITE);
        bm.emissiveIntensity = 3.0;
      } else if (vPulse > 0.15) {
        bm.emissive.copy(COL_EMERALD);
        bm.emissiveIntensity = 2.0;
      } else {
        bm.emissive.copy(selected ? COL_CHAMPAGNE : COL_GOLD);
        bm.emissiveIntensity = selected ? 1.6 : isExecuting ? 1.15 : 0.45;
      }
    }
  });

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* 1. SMARTPHONE / TABLET */}
      <group position={CLIENT_ANCHORS[0]} rotation={[0, 0.34, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.56, 0.86, 0.065]} />
          <meshStandardMaterial color="#d4d4d8" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0, -0.005]}>
          <boxGeometry args={[0.59, 0.89, 0.04]} />
          <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0.03, 0.036]}>
          <planeGeometry args={[0.48, 0.68]} />
          <meshStandardMaterial
            map={phoneTex}
            emissive="#ffffff"
            emissiveMap={phoneTex}
            emissiveIntensity={0.62}
            roughness={0.1}
          />
        </mesh>
        <mesh position={[0, -0.36, 0.036]}>
          <cylinderGeometry args={[0.036, 0.036, 0.01, 20]} />
          <meshStandardMaterial
            ref={(el) => {
              statusMatRefs.current[0] = el;
            }}
            color="#ffffff"
            emissive="#E5BE52"
            emissiveIntensity={1.1}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. BRUSHED ALUMINUM LAPTOP */}
      <group position={CLIENT_ANCHORS[1]} rotation={[0.06, 0.32, 0]}>
        <mesh position={[0, -0.24, 0.14]} castShadow receiveShadow>
          <boxGeometry args={[1.05, 0.055, 0.72]} />
          <meshStandardMaterial color="#d4d4d8" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[0, -0.208, 0.1]}>
          <boxGeometry args={[0.88, 0.014, 0.38]} />
          <meshStandardMaterial color="#14141a" metalness={0.5} roughness={0.45} />
        </mesh>
        <mesh position={[0, -0.208, 0.36]}>
          <boxGeometry args={[0.3, 0.01, 0.17]} />
          <meshStandardMaterial color="#a1a1aa" metalness={0.85} roughness={0.22} />
        </mesh>
        <group position={[0, -0.22, -0.21]} rotation={[-0.22, 0, 0]}>
          <mesh position={[0, 0.36, 0]} castShadow>
            <boxGeometry args={[1.05, 0.72, 0.04]} />
            <meshStandardMaterial color="#18181f" metalness={0.88} roughness={0.2} />
          </mesh>
          <mesh position={[0, 0.36, -0.005]}>
            <boxGeometry args={[1.08, 0.75, 0.025]} />
            <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.18} />
          </mesh>
          <mesh position={[0, 0.36, 0.024]}>
            <planeGeometry args={[0.96, 0.62]} />
            <meshStandardMaterial
              map={laptopTex}
              emissive="#ffffff"
              emissiveMap={laptopTex}
              emissiveIntensity={0.68}
              roughness={0.12}
            />
          </mesh>
          <mesh position={[0, 0.695, 0.024]}>
            <sphereGeometry args={[0.02, 10, 10]} />
            <meshStandardMaterial
              ref={(el) => {
                statusMatRefs.current[1] = el;
              }}
              color="#ffffff"
              emissive="#E5BE52"
              emissiveIntensity={1.1}
              toneMapped={false}
            />
          </mesh>
        </group>
      </group>

      {/* 3. DESKTOP WORKSTATION */}
      <group position={CLIENT_ANCHORS[2]} rotation={[0, 0.3, 0]}>
        <mesh position={[-0.14, 0.24, -0.08]} castShadow>
          <boxGeometry args={[1.08, 0.66, 0.06]} />
          <meshStandardMaterial color="#14141b" metalness={0.88} roughness={0.22} />
        </mesh>
        <mesh position={[-0.14, 0.24, -0.085]}>
          <boxGeometry args={[1.11, 0.69, 0.04]} />
          <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.18} />
        </mesh>
        <mesh position={[-0.14, 0.24, -0.046]}>
          <planeGeometry args={[1.0, 0.58]} />
          <meshStandardMaterial
            map={desktopTex}
            emissive="#ffffff"
            emissiveMap={desktopTex}
            emissiveIntensity={0.68}
            roughness={0.12}
          />
        </mesh>
        <mesh position={[-0.14, -0.16, -0.1]}>
          <boxGeometry args={[0.14, 0.24, 0.06]} />
          <meshStandardMaterial color="#d4d4d8" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[-0.14, -0.28, -0.04]}>
          <boxGeometry args={[0.48, 0.035, 0.34]} />
          <meshStandardMaterial color="#d4d4d8" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[-0.14, -0.27, 0.32]} rotation={[0.08, 0, 0]}>
          <boxGeometry args={[0.84, 0.032, 0.25]} />
          <meshStandardMaterial color="#1b1b22" metalness={0.8} roughness={0.32} />
        </mesh>
        <group position={[0.64, 0.06, -0.06]}>
          <mesh castShadow>
            <boxGeometry args={[0.32, 0.72, 0.52]} />
            <meshStandardMaterial color="#14141b" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh position={[0, 0, 0.265]}>
            <boxGeometry args={[0.26, 0.62, 0.014]} />
            <meshStandardMaterial color="#27272e" metalness={0.85} roughness={0.28} />
          </mesh>
          <mesh position={[0.11, 0, 0.275]}>
            <boxGeometry args={[0.025, 0.48, 0.015]} />
            <meshStandardMaterial
              ref={(el) => {
                statusMatRefs.current[2] = el;
              }}
              color="#ffffff"
              emissive="#E5BE52"
              emissiveIntensity={1.1}
              toneMapped={false}
            />
          </mesh>
        </group>
      </group>

      {/* Physical Barrier Sync Bus Rail */}
      <mesh ref={barrierBarRef} position={[-1.82, 0.04, 0.08]}>
        <cylinderGeometry args={[0.028, 0.028, 2.75, 10]} />
        <meshStandardMaterial
          color="#242016"
          emissive="#D4AF37"
          emissiveIntensity={0.6}
          metalness={0.9}
          roughness={0.2}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
});

// ---------------------------------------------------------------------------
// REAL 3D ENTERPRISE 3U MASTER SERVER STACK
// ---------------------------------------------------------------------------
const EnterpriseMasterServer = React.memo(function EnterpriseMasterServer({
  isExecuting,
  isBottlenecked,
  verifiedWaveRef,
  selected,
  onSelect,
}: {
  isExecuting: boolean;
  isBottlenecked: boolean;
  verifiedWaveRef: React.MutableRefObject<number>;
  selected: boolean;
  onSelect: () => void;
}) {
  const faceplateTex = useMemo(() => createServerFaceplateTexture(), []);
  useEffect(() => () => faceplateTex.dispose(), [faceplateTex]);

  const ledMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const beaconMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const vPulse = verifiedWaveRef.current;

    ledMats.current.forEach((mat, i) => {
      if (!mat) return;
      if (vPulse > 0.15) {
        mat.emissive.copy(COL_EMERALD);
        mat.emissiveIntensity = 2.4;
      } else if (isBottlenecked) {
        mat.emissive.copy(COL_RUBY);
        mat.emissiveIntensity = isExecuting ? 2.2 + Math.sin(t * 10 + i) * 0.5 : 1.3;
      } else {
        mat.emissive.copy(COL_GOLD_BRIGHT);
        mat.emissiveIntensity = isExecuting ? 2.0 + Math.sin(t * 8 + i * 1.4) * 0.45 : 1.05;
      }
    });

    if (beaconMatRef.current) {
      if (vPulse > 0.15) {
        beaconMatRef.current.emissive.copy(COL_EMERALD);
        beaconMatRef.current.emissiveIntensity = 2.2;
      } else if (selected) {
        beaconMatRef.current.emissive.copy(COL_CHAMPAGNE);
        beaconMatRef.current.emissiveIntensity = 2.0;
      } else if (isBottlenecked) {
        beaconMatRef.current.emissive.copy(COL_RUBY);
        beaconMatRef.current.emissiveIntensity = isExecuting ? 1.9 : 0.9;
      } else {
        beaconMatRef.current.emissive.copy(COL_GOLD);
        beaconMatRef.current.emissiveIntensity = isExecuting ? 1.7 : 0.65;
      }
    }
  });

  const unitYs = [0.64, 0.0, -0.64];

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {[
        [-0.78, 0.56],
        [0.78, 0.56],
        [-0.78, -0.56],
        [0.78, -0.56],
      ].map(([x, z], idx) => (
        <mesh key={`post-${idx}`} position={[x, 0, z]}>
          <boxGeometry args={[0.055, 2.02, 0.055]} />
          <meshStandardMaterial color="#d4d4d8" metalness={0.94} roughness={0.16} />
        </mesh>
      ))}

      <mesh position={[0, 1.0, 0]}>
        <boxGeometry args={[1.64, 0.06, 1.2]} />
        <meshStandardMaterial color="#18181f" metalness={0.9} roughness={0.2} />
      </mesh>
      <mesh position={[0, -1.0, 0]}>
        <boxGeometry args={[1.64, 0.06, 1.2]} />
        <meshStandardMaterial color="#18181f" metalness={0.9} roughness={0.2} />
      </mesh>
      <mesh position={[0, 1.04, 0.58]}>
        <boxGeometry args={[1.48, 0.032, 0.03]} />
        <meshStandardMaterial
          ref={beaconMatRef}
          color="#ffffff"
          emissive="#D4AF37"
          emissiveIntensity={0.8}
          toneMapped={false}
        />
      </mesh>

      {unitYs.map((y, idx) => (
        <group key={`unit-${idx}`} position={[0, y, 0]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.48, 0.48, 1.12]} />
            <meshStandardMaterial color="#14141b" metalness={0.88} roughness={0.24} />
          </mesh>
          <mesh position={[0, 0, 0.565]}>
            <planeGeometry args={[1.44, 0.44]} />
            <meshStandardMaterial map={faceplateTex} metalness={0.65} roughness={0.26} />
          </mesh>
          <mesh position={[-0.75, 0, 0.58]}>
            <boxGeometry args={[0.045, 0.36, 0.08]} />
            <meshStandardMaterial color="#e4e4e7" metalness={0.95} roughness={0.14} />
          </mesh>
          <mesh position={[0.75, 0, 0.58]}>
            <boxGeometry args={[0.045, 0.36, 0.08]} />
            <meshStandardMaterial color="#e4e4e7" metalness={0.95} roughness={0.14} />
          </mesh>
          <mesh position={[-0.22, -0.14, 0.575]}>
            <boxGeometry args={[0.56, 0.036, 0.02]} />
            <meshStandardMaterial
              ref={(el) => {
                ledMats.current[idx] = el;
              }}
              color="#ffffff"
              emissive="#E5BE52"
              emissiveIntensity={1.15}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[-0.76, 0, 0]}>
            <boxGeometry args={[0.06, 0.16, 0.32]} />
            <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.18} />
          </mesh>
          <mesh position={[0.76, 0, 0]}>
            <boxGeometry args={[0.06, 0.16, 0.32]} />
            <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.18} />
          </mesh>
        </group>
      ))}
    </group>
  );
});

// ---------------------------------------------------------------------------
// REAL 3D 8-BLADE WORKER COMPUTE CLUSTER WITH SPINNING FANS (Shared GPU Geometries!)
// ---------------------------------------------------------------------------
const WorkerBladeCluster = React.memo(function WorkerBladeCluster({
  activeWorkers,
  physicalCores,
  isParallel,
  isExecuting,
  verifiedWaveRef,
  inspectedWorkerIdx,
  selectedWorker,
  onSelectWorker,
  isExploded,
  onSelectLayer,
  simClockRef,
}: {
  activeWorkers: number;
  physicalCores: number;
  isParallel: boolean;
  isExecuting: boolean;
  verifiedWaveRef: React.MutableRefObject<number>;
  inspectedWorkerIdx: number | null;
  selectedWorker: number | null;
  onSelectWorker?: (idx: number | null) => void;
  isExploded: boolean;
  onSelectLayer?: (layer: MethodologyLayerId) => void;
  simClockRef: React.MutableRefObject<number>;
}) {
  const bladeRefs = useRef<Array<THREE.Group | null>>([]);
  const fanRefs = useRef<Array<THREE.Group | null>>([]);
  const ledMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const cpuMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const loadBarRefs = useRef<Array<THREE.Mesh | null>>([]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const t = simClockRef.current;
    const vPulse = verifiedWaveRef.current;

    for (let i = 0; i < TOTAL_WORKERS; i++) {
      const isActive = i < activeWorkers;
      const isOversub = isActive && isParallel && i >= physicalCores;
      const isSeqCore = !isParallel && i === 0;
      const isClicked = selectedWorker === i;
      const isInspected = inspectedWorkerIdx === i;

      const blade = bladeRefs.current[i];
      if (blade) {
        const [bx, by, bz] = WORKER_POSITIONS[i];
        const pullForward = isClicked ? 0.42 : isActive ? 0.14 : 0.0;
        const explodeShift = isExploded ? 0.2 : 0;
        blade.position.x = THREE.MathUtils.damp(blade.position.x, bx + explodeShift, 5, delta);
        blade.position.y = THREE.MathUtils.damp(blade.position.y, by, 5, delta);
        blade.position.z = THREE.MathUtils.damp(
          blade.position.z,
          bz + (i < 4 ? pullForward : -pullForward),
          5.5,
          delta
        );
      }

      const fan = fanRefs.current[i];
      if (fan) {
        const spinSpeed = isActive ? (isExecuting ? 16.0 : 5.5) : 0.0;
        fan.rotation.z -= delta * spinSpeed;
      }

      const bar = loadBarRefs.current[i];
      if (bar) {
        const fill = isActive
          ? isExecuting
            ? 0.78 + Math.sin(t * 7 + i * 1.4) * 0.2
            : 0.48 + Math.sin(t * 2 + i) * 0.08
          : 0.08;
        bar.scale.x = THREE.MathUtils.damp(bar.scale.x, fill, 6, delta);
      }

      const lMat = ledMats.current[i];
      const cMat = cpuMats.current[i];
      if (lMat && cMat) {
        if (vPulse > 0.15) {
          lMat.emissive.copy(COL_EMERALD);
          lMat.emissiveIntensity = 2.4;
          cMat.emissive.copy(COL_EMERALD);
          cMat.emissiveIntensity = 1.5;
        } else if (isClicked || isInspected) {
          lMat.emissive.copy(COL_EMERALD);
          lMat.emissiveIntensity = 2.4;
          cMat.emissive.copy(COL_EMERALD);
          cMat.emissiveIntensity = 1.6;
        } else if (isOversub || isSeqCore) {
          lMat.emissive.copy(COL_RUBY);
          lMat.emissiveIntensity = isExecuting ? 2.4 + Math.sin(t * 9 + i) * 0.4 : 1.45;
          cMat.emissive.copy(COL_RUBY_DEEP);
          cMat.emissiveIntensity = isExecuting ? 1.6 : 0.85;
        } else if (isActive) {
          lMat.emissive.copy(COL_GOLD_BRIGHT);
          lMat.emissiveIntensity = isExecuting ? 2.2 + Math.sin(t * 6 + i) * 0.4 : 1.3;
          cMat.emissive.copy(COL_GOLD_DEEP);
          cMat.emissiveIntensity = isExecuting ? 1.45 : 0.8;
        } else {
          lMat.emissive.copy(COL_IDLE_LED);
          lMat.emissiveIntensity = 0.1;
          cMat.emissive.copy(COL_IDLE_DARK);
          cMat.emissiveIntensity = 0.04;
        }
      }
    }
  });

  return (
    <group>
      <group position={[2.66 + (isExploded ? 0.2 : 0), 0, 0]}>
        {[
          [-0.8, 0.84],
          [0.8, 0.84],
          [-0.8, -0.84],
          [0.8, -0.84],
        ].map(([x, z], idx) => (
          <mesh key={`rack-col-${idx}`} position={[x, 0, z]}>
            <boxGeometry args={[0.055, 3.4, 0.055]} />
            <meshStandardMaterial color="#d4d4d8" metalness={0.94} roughness={0.16} />
          </mesh>
        ))}
        <mesh position={[0, 1.7, 0]}>
          <boxGeometry args={[1.68, 0.07, 1.76]} />
          <meshStandardMaterial color="#14141b" metalness={0.9} roughness={0.22} />
        </mesh>
        <mesh position={[0, -1.7, 0]}>
          <boxGeometry args={[1.68, 0.07, 1.76]} />
          <meshStandardMaterial color="#14141b" metalness={0.9} roughness={0.22} />
        </mesh>
        <mesh position={[0, 1.74, 0.86]}>
          <boxGeometry args={[1.6, 0.025, 0.03]} />
          <meshStandardMaterial color="#C89B2B" metalness={0.94} roughness={0.16} />
        </mesh>
      </group>

      {WORKER_POSITIONS.map((pos, idx) => (
        <group
          key={`worker-blade-${idx}`}
          ref={(el) => {
            bladeRefs.current[idx] = el;
          }}
          position={pos}
          onClick={(e) => {
            e.stopPropagation();
            if (isExploded && onSelectLayer) onSelectLayer('workers');
            else if (onSelectWorker) onSelectWorker(selectedWorker === idx ? null : idx);
          }}
        >
          <mesh geometry={SHARED_BLADE_BODY_GEO} material={SHARED_MAT_CHASSIS} />
          <mesh position={[0, 0.29, 0]} geometry={SHARED_BLADE_RAIL_GEO} material={SHARED_MAT_SILVER} />
          <mesh position={[0, -0.29, 0]} geometry={SHARED_BLADE_RAIL_GEO} material={SHARED_MAT_SILVER} />
          <mesh position={[-0.08, 0.34, 0]} geometry={SHARED_BLADE_CPU_GEO}>
            <meshStandardMaterial
              ref={(el) => {
                cpuMats.current[idx] = el;
              }}
              color="#D4AF37"
              emissive="#D4AF37"
              emissiveIntensity={0.4}
              metalness={0.92}
              roughness={0.18}
              toneMapped={false}
            />
          </mesh>

          <group position={[0.14, 0.02, 0.4]}>
            <mesh geometry={SHARED_FAN_RING_GEO} material={SHARED_MAT_RING} />
            <group
              ref={(el) => {
                fanRefs.current[idx] = el;
              }}
            >
              <mesh rotation={[Math.PI / 2, 0, 0]} geometry={SHARED_FAN_HUB_GEO} material={SHARED_MAT_GOLD} />
              {[0, 1, 2, 3, 4, 5].map((b) => {
                const a = (b / 6) * Math.PI * 2;
                return (
                  <mesh
                    key={`fblade-${b}`}
                    position={[Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0]}
                    rotation={[0.35, 0, a]}
                    geometry={SHARED_FAN_BLADE_GEO}
                    material={SHARED_MAT_SILVER_BRIGHT}
                  />
                );
              })}
            </group>
          </group>

          <mesh position={[-0.22, 0.12, 0.4]} geometry={SHARED_BLADE_BAR_BG_GEO} material={SHARED_MAT_DARK_INSET} />
          <mesh
            ref={(el) => {
              loadBarRefs.current[idx] = el;
            }}
            position={[-0.22, 0.12, 0.415]}
            geometry={SHARED_BLADE_BAR_FG_GEO}
          >
            <meshStandardMaterial
              ref={(el) => {
                ledMats.current[idx] = el;
              }}
              color="#ffffff"
              emissive="#E5BE52"
              emissiveIntensity={1.15}
              toneMapped={false}
            />
          </mesh>

          <mesh position={[-0.24, -0.14, 0.415]} geometry={SHARED_BLADE_HANDLE_GEO} material={SHARED_MAT_SILVER} />
        </group>
      ))}
    </group>
  );
});

// ---------------------------------------------------------------------------
// REAL HARDWARE 3-TIER SCENE (Adaptive Obsidian Darkroom <-> Alabaster Daylight Studio!)
// ---------------------------------------------------------------------------
function RealHardwareClientServerScene({
  theme,
  introActive,
  activeTab,
  overviewSlide,
  job,
  paramValue,
  serverType,
  activeWorkers,
  physicalCores,
  clientCount,
  phase,
  verifiedPulseKey,
  inspectedClient,
  selectedLayer,
  onSelectLayer,
  autoRotate,
  simPaused,
  simSpeed,
  cameraCommand,
  zoomCommand,
  selectedWorker,
  onSelectWorker,
  fpsBadgeRef,
}: ComputeCore3DProps & { fpsBadgeRef: React.RefObject<HTMLSpanElement> }) {
  const { camera, size } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const isLight = theme === 'light';

  const rootRef = useRef<THREE.Group>(null);
  const clientReqInstRef = useRef<THREE.InstancedMesh>(null);
  const clientAckInstRef = useRef<THREE.InstancedMesh>(null);
  const workerReqInstRef = useRef<THREE.InstancedMesh>(null);
  const workerAckInstRef = useRef<THREE.InstancedMesh>(null);
  const holQueueInstRef = useRef<THREE.InstancedMesh>(null);
  const workerCableMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const clientCableMats = useRef<Array<THREE.MeshStandardMaterial | null>>([]);

  const simClockRef = useRef(0);
  const bootProgressRef = useRef(introActive ? 0.05 : 1);
  const verifiedWaveRef = useRef(0);
  const lastVerifiedKeyRef = useRef(verifiedPulseKey);
  const barrierFlashRef = useRef(0);
  const fpsAccumRef = useRef({ frames: 0, lastTs: performance.now() });

  const aspect = Math.max(0.65, size.width / Math.max(1, size.height));
  const fitZ = aspect < 1.15 ? 11.4 / Math.max(0.75, aspect) : 10.6;

  const camTransitionRef = useRef<{ active: boolean; targetPos: THREE.Vector3 }>({
    active: false,
    targetPos: new THREE.Vector3(0.15, 2.75, 11.8),
  });

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const pt = useMemo(() => new THREE.Vector3(), []);
  const tangent = useMemo(() => new THREE.Vector3(), []);
  const lookTarget = useMemo(() => new THREE.Vector3(), []);

  const floorGridTex = useMemo(() => createLabFloorGridTexture(isLight), [isLight]);
  useEffect(() => () => floorGridTex.dispose(), [floorGridTex]);

  const clientCurves = useMemo(() => {
    return CLIENT_ANCHORS.map(([cx, cy, cz]) => {
      const start = new THREE.Vector3(cx + 0.58, cy, cz);
      const mid1 = new THREE.Vector3(-1.68, cy * 0.72, cz * 0.6);
      const mid2 = new THREE.Vector3(-1.18, cy * 0.22, cz * 0.25);
      const end = MASTER_LEFT_PORT.clone().add(new THREE.Vector3(0, cy * 0.3, cz * 0.15));
      return new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
    });
  }, []);

  const clientLUTs = useMemo(() => clientCurves.map(sampleCurveLUT), [clientCurves]);

  const clientCableGeoms = useMemo(
    () => clientCurves.map((c) => new THREE.TubeGeometry(c, 20, 0.025, 6, false)),
    [clientCurves]
  );

  const workerCurves = useMemo(() => {
    return WORKER_POSITIONS.map(([wx, wy, wz]) => {
      const start = MASTER_RIGHT_PORT.clone().add(new THREE.Vector3(0, wy * 0.35, wz * 0.25));
      const mid1 = new THREE.Vector3(1.28, wy * 0.52, wz * 0.55);
      const mid2 = new THREE.Vector3(1.72, wy * 0.92, wz * 0.85);
      const end = new THREE.Vector3(wx - 0.4, wy, wz);
      return new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
    });
  }, []);

  const workerLUTs = useMemo(() => workerCurves.map(sampleCurveLUT), [workerCurves]);

  const workerCableGeoms = useMemo(
    () => workerCurves.map((c) => new THREE.TubeGeometry(c, 20, 0.021, 6, false)),
    [workerCurves]
  );

  useEffect(() => {
    return () => {
      clientCableGeoms.forEach((g) => g.dispose());
      workerCableGeoms.forEach((g) => g.dispose());
    };
  }, [clientCableGeoms, workerCableGeoms]);

  useEffect(() => {
    if (verifiedPulseKey !== lastVerifiedKeyRef.current) {
      lastVerifiedKeyRef.current = verifiedPulseKey;
      verifiedWaveRef.current = 1.0;
    }
  }, [verifiedPulseKey]);

  useEffect(() => {
    if (phase === 'barrier_sync') barrierFlashRef.current = 1.0;
  }, [phase]);

  useEffect(() => {
    const map: Record<CameraPreset, THREE.Vector3> = {
      iso: new THREE.Vector3(0.15, 2.75, fitZ),
      front: new THREE.Vector3(0.0, 0.35, fitZ + 0.4),
      top: new THREE.Vector3(0.0, fitZ * 0.92, 2.8),
      exploded: new THREE.Vector3(0.55, 2.85, fitZ + 0.4),
    };
    camTransitionRef.current = {
      active: true,
      targetPos: map[cameraCommand.preset].clone(),
    };
  }, [cameraCommand, fitZ]);

  useEffect(() => {
    if (zoomCommand.nonce === 0) return;
    const dir = camera.position.clone().normalize();
    const nextDist = THREE.MathUtils.clamp(camera.position.length() + zoomCommand.delta, 6.2, 18.0);
    camTransitionRef.current = {
      active: true,
      targetPos: dir.multiplyScalar(nextDist),
    };
  }, [zoomCommand, camera]);

  const isExploded =
    activeTab === 'methodology' || (activeTab === 'overview' && overviewSlide === 2);
  const isExecuting =
    phase === 'executing' || phase === 'barrier_sync' || phase === 'warming_up';
  const isParallelVisual = serverType === 'parallel';

  const effectiveActiveWorkers = useMemo(() => {
    if (inspectedClient) {
      return inspectedClient.serverType === 'sequential' ? 1 : inspectedClient.workers;
    }
    return serverType === 'sequential' ? 1 : Math.min(TOTAL_WORKERS, Math.max(1, activeWorkers));
  }, [serverType, activeWorkers, inspectedClient]);

  const isBottlenecked = !isParallelVisual;
  const inspectedDeviceIdx =
    inspectedClient !== null ? inspectedClient.clientId % CLIENT_LANE_COUNT : null;
  const inspectedWorkerIdx =
    inspectedClient !== null
      ? inspectedClient.serverType === 'sequential'
        ? 0
        : inspectedClient.clientId % Math.max(1, inspectedClient.workers)
      : null;

  useFrame((_, rawDelta) => {
    // Live FPS readout updated cleanly every 450ms via direct DOM textContent (ZERO React re-renders!)
    const acc = fpsAccumRef.current;
    acc.frames++;
    const now = performance.now();
    const dtMs = now - acc.lastTs;
    if (dtMs >= 450) {
      const liveFps = Math.round((acc.frames * 1000) / dtMs);
      if (fpsBadgeRef.current) {
        fpsBadgeRef.current.textContent = `${liveFps} FPS`;
      }
      acc.frames = 0;
      acc.lastTs = now;
    }

    const delta = Math.min(rawDelta, 0.05);
    if (!simPaused) simClockRef.current += delta * simSpeed;
    const t = simClockRef.current;

    const targetBoot = introActive ? Math.min(1, bootProgressRef.current + delta * 0.4) : 1;
    bootProgressRef.current = THREE.MathUtils.damp(bootProgressRef.current, targetBoot, 3.2, delta);
    const boot = bootProgressRef.current;

    if (verifiedWaveRef.current > 0) {
      verifiedWaveRef.current = Math.max(0, verifiedWaveRef.current - delta * 0.52);
    }
    if (barrierFlashRef.current > 0) {
      barrierFlashRef.current = Math.max(0, barrierFlashRef.current - delta * 1.2);
    }

    if (camTransitionRef.current.active) {
      camera.position.lerp(camTransitionRef.current.targetPos, 1 - Math.exp(-5.5 * delta));
      if (camera.position.distanceTo(camTransitionRef.current.targetPos) < 0.04) {
        camTransitionRef.current.active = false;
      }
      controlsRef.current?.update();
    }

    if (rootRef.current) {
      const s = THREE.MathUtils.damp(rootRef.current.scale.x, boot, 4.5, delta);
      rootRef.current.scale.setScalar(Math.max(0.01, s));
    }

    const flowSpeed = isExecuting ? 0.85 : 0.36;

    clientCableMats.current.forEach((mat, lane) => {
      if (!mat) return;
      if (verifiedWaveRef.current > 0.15 || inspectedDeviceIdx === lane) {
        mat.emissive.copy(COL_EMERALD_CABLE);
        mat.emissiveIntensity = 1.4;
      } else if (isBottlenecked) {
        mat.emissive.copy(COL_RUBY);
        mat.emissiveIntensity = isExecuting ? 1.1 : 0.48;
      } else {
        mat.emissive.copy(COL_GOLD_DEEP);
        mat.emissiveIntensity = selectedLayer === 'tcp' ? 1.6 : isExecuting ? 1.0 : 0.42;
      }
    });

    workerCableMats.current.forEach((mat, wIdx) => {
      if (!mat) return;
      const active = wIdx < effectiveActiveWorkers;
      const oversub = active && isParallelVisual && wIdx >= physicalCores;
      if (verifiedWaveRef.current > 0.15 || inspectedWorkerIdx === wIdx) {
        mat.emissive.copy(COL_EMERALD_CABLE);
        mat.emissiveIntensity = 1.6;
      } else if (oversub || (isBottlenecked && wIdx === 0)) {
        mat.emissive.copy(COL_RUBY);
        mat.emissiveIntensity = isExecuting ? 1.5 : 0.82;
      } else if (active) {
        mat.emissive.copy(COL_GOLD);
        mat.emissiveIntensity = isExecuting ? 1.35 : 0.65;
      } else {
        mat.emissive.copy(isLight ? COL_IDLE_LIGHT : COL_IDLE_DARK);
        mat.emissiveIntensity = 0.05;
      }
    });

    if (clientReqInstRef.current) {
      let idx = 0;
      for (let lane = 0; lane < CLIENT_LANE_COUNT; lane++) {
        const lut = clientLUTs[lane];
        for (let k = 0; k < REQ_PER_CLIENT_LANE; k++) {
          const u = (t * flowSpeed + k / REQ_PER_CLIENT_LANE + lane * 0.17) % 1;
          readCurveLUT(lut, u, pt, tangent);
          dummy.position.copy(pt);
          lookTarget.copy(pt).add(tangent);
          dummy.lookAt(lookTarget);
          const show = !isBottlenecked || k < 2;
          dummy.scale.set(show ? 0.075 : 0.0001, show ? 0.075 : 0.0001, show ? 0.16 : 0.0001);
          dummy.updateMatrix();
          clientReqInstRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      clientReqInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (clientAckInstRef.current) {
      let idx = 0;
      for (let lane = 0; lane < CLIENT_LANE_COUNT; lane++) {
        const lut = clientLUTs[lane];
        for (let k = 0; k < 3; k++) {
          const u = 1 - ((t * flowSpeed * 0.9 + k / 3 + lane * 0.25) % 1);
          readCurveLUT(lut, u, pt);
          dummy.position.copy(pt);
          dummy.position.y += 0.08;
          const show = !isBottlenecked || (lane === 1 && k === 0);
          dummy.scale.setScalar(show ? 0.068 : 0.0001);
          dummy.rotation.set(t * 2, t * 2, 0);
          dummy.updateMatrix();
          clientAckInstRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      clientAckInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (workerReqInstRef.current && workerAckInstRef.current) {
      let rIdx = 0;
      let aIdx = 0;
      for (let w = 0; w < TOTAL_WORKERS; w++) {
        const active = w < effectiveActiveWorkers;
        const lut = workerLUTs[w];
        for (let k = 0; k < REQ_PER_WORKER_LANE; k++) {
          if (!active) {
            dummy.scale.setScalar(0.0001);
            dummy.updateMatrix();
            workerReqInstRef.current.setMatrixAt(rIdx++, dummy.matrix);
            workerAckInstRef.current.setMatrixAt(aIdx++, dummy.matrix);
            continue;
          }
          const uReq = (t * flowSpeed * 1.15 + k / REQ_PER_WORKER_LANE + w * 0.13) % 1;
          readCurveLUT(lut, uReq, pt, tangent);
          dummy.position.copy(pt);
          lookTarget.copy(pt).add(tangent);
          dummy.lookAt(lookTarget);
          dummy.scale.set(0.065, 0.065, 0.15);
          dummy.updateMatrix();
          workerReqInstRef.current.setMatrixAt(rIdx++, dummy.matrix);

          const uAck = 1 - ((t * flowSpeed * 1.0 + k / REQ_PER_WORKER_LANE + w * 0.21) % 1);
          readCurveLUT(lut, uAck, pt);
          dummy.position.copy(pt);
          dummy.position.y += 0.075;
          dummy.scale.setScalar(0.058);
          dummy.rotation.set(t * 2, t * 3, 0);
          dummy.updateMatrix();
          workerAckInstRef.current.setMatrixAt(aIdx++, dummy.matrix);
        }
      }
      workerReqInstRef.current.instanceMatrix.needsUpdate = true;
      workerAckInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (holQueueInstRef.current) {
      for (let i = 0; i < HOL_QUEUE_COUNT; i++) {
        if (!isBottlenecked) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          holQueueInstRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const march = (t * (isExecuting ? 0.7 : 0.25)) % 1;
        const slot = Math.max(0, i - march);
        const x = -0.94 - slot * 0.15;
        const y = 0.02 + Math.sin(slot * 0.6) * 0.045;
        const z = 0.22 + Math.cos(slot * 0.5) * 0.04;
        const jitter = isExecuting && i > 0 ? Math.sin(t * 18 + i * 2) * 0.012 : 0;
        dummy.position.set(x, y + jitter, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.105, 0.105, 0.105);
        dummy.updateMatrix();
        holQueueInstRef.current.setMatrixAt(i, dummy.matrix);
      }
      holQueueInstRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  const bgHex = isLight ? '#EFECE6' : '#060608';

  return (
    <>
      <color attach="background" args={[bgHex]} />
      <fogExp2 attach="fog" args={[bgHex, isLight ? 0.016 : 0.028]} />

      {/* Memoized HDRI Softboxes (Baked ONCE — never regenerates on tab switches!) */}
      <StudioEnvironment isLight={isLight} />

      <ambientLight intensity={isLight ? 0.92 : 0.42} color="#faf8f5" />
      <directionalLight position={[6, 10, 8]} intensity={isLight ? 2.4 : 2.0} color="#ffffff" />
      <directionalLight position={[-7, 6, 4]} intensity={isLight ? 1.5 : 1.3} color="#F5D67B" />
      <directionalLight position={[0, -4, 6]} intensity={isLight ? 0.9 : 0.65} color="#e4e4e7" />

      <group ref={rootRef}>
        <mesh position={[0, -1.96, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[12.5, 8.5]} />
          <meshBasicMaterial
            map={floorGridTex}
            transparent
            opacity={isLight ? 0.85 : 0.72}
            depthWrite={false}
          />
        </mesh>
        {/* frames={1} bakes soft studio shadows ONCE instead of rendering the whole scene 120x/sec! */}
        <ContactShadows
          position={[0, -1.94, 0]}
          frames={1}
          resolution={256}
          opacity={isLight ? 0.34 : 0.56}
          scale={12}
          blur={2.2}
          far={4.5}
          color={isLight ? '#2a2620' : '#000000'}
        />

        {/* ZONE 1: REAL CLIENT DEVICES */}
        <ClientDeviceFleet
          job={job}
          paramValue={paramValue}
          clientCount={clientCount}
          phase={phase}
          isExecuting={isExecuting}
          isBottlenecked={isBottlenecked}
          barrierFlashRef={barrierFlashRef}
          verifiedWaveRef={verifiedWaveRef}
          inspectedDeviceIdx={inspectedDeviceIdx}
          selected={selectedLayer === 'clients'}
          onSelect={() => onSelectLayer?.('clients')}
        />

        {/* ZONE 2: ENTERPRISE 3U MASTER SERVER */}
        <EnterpriseMasterServer
          isExecuting={isExecuting}
          isBottlenecked={isBottlenecked}
          verifiedWaveRef={verifiedWaveRef}
          selected={selectedLayer === 'master'}
          onSelect={() => onSelectLayer?.('master')}
        />

        {/* ZONE 3: 8-BLADE WORKER COMPUTE RACK */}
        <WorkerBladeCluster
          activeWorkers={effectiveActiveWorkers}
          physicalCores={physicalCores}
          isParallel={isParallelVisual}
          isExecuting={isExecuting}
          verifiedWaveRef={verifiedWaveRef}
          inspectedWorkerIdx={inspectedWorkerIdx}
          selectedWorker={selectedWorker}
          onSelectWorker={onSelectWorker}
          isExploded={isExploded}
          onSelectLayer={onSelectLayer}
          simClockRef={simClockRef}
        />

        {/* PHYSICAL CABLES: CLIENTS <-> MASTER */}
        <group
          onClick={(e) => {
            e.stopPropagation();
            onSelectLayer?.('tcp');
          }}
        >
          {clientCableGeoms.map((geom, i) => (
            <mesh key={`ccable-${i}`} geometry={geom}>
              <meshStandardMaterial
                ref={(el) => {
                  clientCableMats.current[i] = el;
                }}
                color={isLight ? '#3f3f46' : '#27272e'}
                emissive="#D4AF37"
                emissiveIntensity={0.45}
                metalness={0.85}
                roughness={0.25}
              />
            </mesh>
          ))}
        </group>

        {/* PHYSICAL PATCH CABLES: MASTER <-> WORKERS */}
        <group
          onClick={(e) => {
            e.stopPropagation();
            onSelectLayer?.('tcp');
          }}
        >
          {workerCableGeoms.map((geom, i) => (
            <mesh key={`wcable-${i}`} geometry={geom}>
              <meshStandardMaterial
                ref={(el) => {
                  workerCableMats.current[i] = el;
                }}
                color={isLight ? '#52525b' : '#27272e'}
                emissive="#D4AF37"
                emissiveIntensity={0.5}
                metalness={0.85}
                roughness={0.25}
              />
            </mesh>
          ))}
        </group>

        {/* PACKETS (Burnished Gold in Light mode, Radiant Champagne Gold in Dark mode) */}
        <instancedMesh
          ref={clientReqInstRef}
          args={[undefined, undefined, CLIENT_LANE_COUNT * REQ_PER_CLIENT_LANE]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color={isLight ? '#B48318' : '#FAF0C8'} toneMapped={false} />
        </instancedMesh>

        <instancedMesh
          ref={clientAckInstRef}
          args={[undefined, undefined, CLIENT_LANE_COUNT * 3]}
        >
          <octahedronGeometry args={[1, 0]} />
          <meshBasicMaterial color={isLight ? '#059669' : '#34D399'} toneMapped={false} />
        </instancedMesh>

        <instancedMesh
          ref={workerReqInstRef}
          args={[undefined, undefined, TOTAL_WORKERS * REQ_PER_WORKER_LANE]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial
            color={isBottlenecked ? '#E11D48' : isLight ? '#C89B2B' : '#F5D67B'}
            toneMapped={false}
          />
        </instancedMesh>

        <instancedMesh
          ref={workerAckInstRef}
          args={[undefined, undefined, TOTAL_WORKERS * REQ_PER_WORKER_LANE]}
        >
          <octahedronGeometry args={[1, 0]} />
          <meshBasicMaterial color={isLight ? '#059669' : '#34D399'} toneMapped={false} />
        </instancedMesh>

        <instancedMesh ref={holQueueInstRef} args={[undefined, undefined, HOL_QUEUE_COUNT]}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#E11D48" toneMapped={false} />
        </instancedMesh>

        {/* ADAPTIVE ARCHITECTURAL 3-TIER HARDWARE LABELS */}
        {!introActive && (
          <>
            <TierLabel
              position={[-2.55, 2.15, 0]}
              tag="01"
              title={`CLIENTS (N=${clientCount})`}
              isLight={isLight}
              active={selectedLayer === 'clients'}
              onClick={() => onSelectLayer?.('clients')}
            />
            <TierLabel
              position={[0, 1.5, 0]}
              tag="02"
              title={isBottlenecked ? 'SEQ SERVER · MAIN THREAD' : 'MASTER SERVER :65432'}
              isLight={isLight}
              warning={isBottlenecked}
              active={selectedLayer === 'master'}
              onClick={() => onSelectLayer?.('master')}
            />
            <TierLabel
              position={[2.62, 2.15, 0]}
              tag="03"
              title={
                isBottlenecked
                  ? '1 ACTIVE CORE · 7 IDLE'
                  : `WORKERS (${effectiveActiveWorkers}/8)`
              }
              isLight={isLight}
              warning={isBottlenecked}
              active={selectedLayer === 'workers'}
              onClick={() => onSelectLayer?.('workers')}
            />
          </>
        )}
      </group>

      <OrbitControls
        ref={controlsRef}
        target={[0.05, 0.05, 0]}
        enablePan={false}
        enableZoom={true}
        zoomSpeed={0.85}
        minDistance={6.2}
        maxDistance={18.0}
        enableDamping
        dampingFactor={0.062}
        rotateSpeed={0.72}
        autoRotate={autoRotate && !simPaused}
        autoRotateSpeed={0.55 * simSpeed}
        minPolarAngle={Math.PI * 0.14}
        maxPolarAngle={Math.PI * 0.56}
        onStart={() => {
          camTransitionRef.current.active = false;
        }}
      />
    </>
  );
}

const TierLabel = React.memo(function TierLabel({
  position,
  tag,
  title,
  isLight,
  active,
  warning = false,
  onClick,
}: {
  position: [number, number, number];
  tag: string;
  title: string;
  isLight: boolean;
  active: boolean;
  warning?: boolean;
  onClick: () => void;
}) {
  const cls = isLight
    ? active
      ? 'scale-105 border-[#9A7218] bg-[#FAF0C8] text-[#111116] shadow-md'
      : warning
        ? 'border-[#BE123C]/50 bg-[#FFF1F2]/95 text-[#BE123C] shadow-sm'
        : 'border-zinc-900/15 bg-white/92 text-zinc-800 shadow-sm hover:border-[#9A7218]'
    : active
      ? 'scale-105 border-[#FAF0C8] bg-[#D4AF37]/30 text-white shadow-[0_0_16px_rgba(212,175,55,0.45)]'
      : warning
        ? 'border-[#F43F5E]/60 bg-[#1a090e]/92 text-[#FB7185]'
        : 'border-white/20 bg-[#0b0b0f]/92 text-zinc-200 hover:border-[#D4AF37]/70 hover:text-white';

  return (
    <Html position={position} center zIndexRange={[10, 0]}>
      <button
        type="button"
        onClick={onClick}
        className={`flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 font-mono text-[9.5px] font-semibold tracking-wider transition-colors ${cls}`}
      >
        <span className={warning ? 'text-[#E11D48]' : isLight ? 'text-[#9A7218]' : 'text-[#F5D67B]'}>
          {tag}
        </span>
        <span>{title}</span>
      </button>
    </Html>
  );
});

class WebGLErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#060608] dark:bg-[#060608]">
          <div className="rounded-2xl border border-[#D4AF37]/35 bg-zinc-950/90 px-6 py-4 text-center">
            <p className="font-mono text-xs uppercase tracking-widest text-[#F5D67B]">
              WebGL Unavailable (2D View Active)
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const ComputeCore3D: React.FC<ComputeCore3DProps> = React.memo((props) => {
  const isLight = props.theme === 'light';
  const fpsBadgeRef = useRef<HTMLSpanElement>(null);

  return (
    <WebGLErrorBoundary>
      <div
        className={`relative h-full w-full overflow-hidden transition-colors duration-300 ${isLight ? 'bg-[#EFECE6]' : 'bg-[#060608]'
          }`}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: isLight
              ? 'radial-gradient(ellipse 75% 60% at 50% 42%, rgba(255, 255, 255, 0.7) 0%, rgba(239, 236, 230, 0) 75%)'
              : 'radial-gradient(ellipse 75% 60% at 50% 45%, rgba(212, 175, 55, 0.1) 0%, rgba(255, 255, 255, 0.02) 45%, rgba(6, 6, 8, 0) 75%)',
          }}
        />
        <Canvas
          dpr={[1, 1.25]}
          camera={{ position: [0.15, 2.75, 11.8], fov: 42, near: 0.1, far: 80 }}
          gl={{
            antialias: true,
            alpha: false,
            depth: true,
            stencil: false,
            powerPreference: 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: isLight ? 1.08 : 1.22,
          }}
        >
          <RealHardwareClientServerScene {...props} fpsBadgeRef={fpsBadgeRef} />
        </Canvas>
        {!props.introActive && (
          <span
            ref={fpsBadgeRef}
            title="Live display-synced WebGL frame rate (240Hz-ready <4ms pipeline)"
            className="pointer-events-none absolute bottom-2 right-3 rounded-full border border-zinc-900/12 bg-white/85 px-2 py-0.5 font-mono text-[9.5px] font-semibold tracking-wider text-zinc-600 dark:border-white/12 dark:bg-[#0b0b0f]/85 dark:text-[#F5D67B]"
          >
            -- FPS
          </span>
        )}
      </div>
    </WebGLErrorBoundary>
  );
});
