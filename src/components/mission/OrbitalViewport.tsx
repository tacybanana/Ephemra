'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, Focus, RotateCcw } from 'lucide-react';
import {
  eciKmToThreeCoords,
  interpolateEciPositionKm,
  type SampledOrbitScene,
} from '@/lib/astro/orbitSampler';
import { R_EARTH_KM } from '@/lib/astro/sgp4Propagator';

export type ViewportCameraMode = 'overview' | 'tca_closeup';

interface OrbitalViewportProps {
  orbitScene: SampledOrbitScene | null;
  offsetSeconds: number;
  screeningThresholdKm: number;
  resetCounter: number;
  primaryName: string;
  threatName: string;
}

const EARTH_RADIUS_THREE = R_EARTH_KM / 1000; // 6.378137 units
const VISUAL_DIV_FACTOR = 25;

function createLatLonGridGeometry(radius: number): THREE.BufferGeometry {
  const vertices: number[] = [];
  const segs = 96;

  // Latitude rings every 15 deg
  for (let lat = -75; lat <= 75; lat += 15) {
    const phi = THREE.MathUtils.degToRad(lat);
    const y = radius * Math.sin(phi);
    const rRing = radius * Math.cos(phi);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      vertices.push(
        rRing * Math.cos(a0),
        y,
        rRing * Math.sin(a0),
        rRing * Math.cos(a1),
        y,
        rRing * Math.sin(a1),
      );
    }
  }

  // Longitude meridians every 15 deg
  for (let lon = 0; lon < 360; lon += 15) {
    const theta = THREE.MathUtils.degToRad(lon);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let i = 0; i < segs; i++) {
      const lat0 = -Math.PI / 2 + (i / segs) * Math.PI;
      const lat1 = -Math.PI / 2 + ((i + 1) / segs) * Math.PI;
      const r0 = radius * Math.cos(lat0);
      const r1 = radius * Math.cos(lat1);
      vertices.push(
        r0 * cosT,
        radius * Math.sin(lat0),
        r0 * sinT,
        r1 * cosT,
        radius * Math.sin(lat1),
        r1 * sinT,
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  return geometry;
}

function createStarfieldPoints(): THREE.Points {
  const count = 420;
  const positions = new Float32Array(count * 3);
  // Deterministic Fibonacci-sphere + pseudo-random radius so scene renders identically every load.
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i * 7.13;
    const dist = 78 + ((i * 37) % 35);
    positions[i * 3] = Math.cos(theta) * radiusAtY * dist;
    positions[i * 3 + 1] = y * dist;
    positions[i * 3 + 2] = Math.sin(theta) * radiusAtY * dist;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x64748b,
    size: 0.14,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.65,
  });
  return new THREE.Points(geometry, material);
}

function createAtmosphereRim(radius: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 48, 36);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      rimColor: { value: new THREE.Color(0x38bdf8) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 rimColor;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(0.0, dot(-vNormal, vViewDir)), 3.5);
        gl_FragColor = vec4(rimColor, fresnel * 0.28);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Mesh(geometry, material);
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      obj.geometry.dispose();
      const mat = obj.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else {
        mat.dispose();
      }
    }
  });
}

function buildLine(points: THREE.Vector3[], color: number, opacity: number): THREE.Line {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
  return new THREE.Line(geometry, material);
}

export function OrbitalViewport({
  orbitScene,
  offsetSeconds,
  screeningThresholdKm,
  resetCounter,
  primaryName,
  threatName,
}: OrbitalViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cameraMode, setCameraMode] = useState<ViewportCameraMode>('overview');
  const [amplifyDivergence, setAmplifyDivergence] = useState<boolean>(true);
  const [webglError, setWebglError] = useState<string | null>(null);

  const threeRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    orbitGroup: THREE.Group;
    primaryMarker: THREE.Mesh;
    debrisMarker: THREE.Mesh;
    maneuverMarker: THREE.Mesh;
    tcaRing: THREE.Mesh;
  } | null>(null);

  const applyCameraFocus = useCallback(
    (mode: ViewportCameraMode, sceneData: SampledOrbitScene | null) => {
      const ctx = threeRef.current;
      if (!ctx) return;

      if (!sceneData || sceneData.primaryNominal.states.length === 0) {
        ctx.controls.target.set(0, 0, 0);
        ctx.camera.position.set(17, 10, 17);
        ctx.controls.update();
        return;
      }

      const tcaPosKm = interpolateEciPositionKm(sceneData.primaryNominal, sceneData.tcaMs);
      const tcaVec = new THREE.Vector3(...eciKmToThreeCoords(tcaPosKm));

      if (mode === 'tca_closeup') {
        const radial = tcaVec.clone().normalize();
        const tangentOffset = new THREE.Vector3(-radial.z, 0.4, radial.x).normalize();
        ctx.controls.target.copy(tcaVec);
        ctx.camera.position
          .copy(tcaVec)
          .addScaledVector(radial, 0.28)
          .addScaledVector(tangentOffset, 0.24);
      } else {
        const radial = tcaVec.clone().normalize();
        const upRef = Math.abs(radial.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const tangent = new THREE.Vector3().crossVectors(upRef, radial).normalize();
        const bitangent = new THREE.Vector3().crossVectors(radial, tangent).normalize();
        ctx.controls.target.copy(tcaVec).multiplyScalar(0.15);
        ctx.camera.position
          .copy(radial)
          .multiplyScalar(25.5)
          .addScaledVector(tangent, 6.5)
          .addScaledVector(bitangent, 4.5);
      }

      ctx.controls.update();
    },
    [],
  );

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'WebGL context unavailable in this browser.';
      queueMicrotask(() => setWebglError(msg));
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x070b12, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.002, 260);
    camera.position.set(12, 8, 12);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.02;
    controls.maxDistance = 65;

    // Subtle aerospace directional lighting
    scene.add(new THREE.AmbientLight(0x94a3b8, 0.9));
    const sunLight = new THREE.DirectionalLight(0xe2e8f0, 1.25);
    sunLight.position.set(22, 14, 18);
    scene.add(sunLight);
    const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
    fillLight.position.set(-18, -10, -16);
    scene.add(fillLight);

    // Starfield
    const stars = createStarfieldPoints();
    scene.add(stars);

    // Earth group (dark matte core + precision lat/lon grid + subtle rim)
    const earthGroup = new THREE.Group();
    const earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS_THREE, 64, 48),
      new THREE.MeshPhongMaterial({
        color: 0x0c1b30,
        emissive: 0x040a16,
        specular: 0x1e3a5f,
        shininess: 16,
      }),
    );
    earthGroup.add(earthMesh);

    const gridLines = new THREE.LineSegments(
      createLatLonGridGeometry(EARTH_RADIUS_THREE + 0.014),
      new THREE.LineBasicMaterial({
        color: 0x254b7a,
        transparent: true,
        opacity: 0.6,
      }),
    );
    earthGroup.add(gridLines);

    const atmosphere = createAtmosphereRim(EARTH_RADIUS_THREE + 0.22);
    earthGroup.add(atmosphere);
    scene.add(earthGroup);

    // Dynamic orbit & conjunction group
    const orbitGroup = new THREE.Group();
    scene.add(orbitGroup);

    // Real-time satellite position markers
    const primaryMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    );
    const debrisMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.12, 0),
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    );
    const maneuverMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.105, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0x10b981 }),
    );
    maneuverMarker.visible = false;

    const tcaRing = new THREE.Mesh(
      new THREE.RingGeometry(0.14, 0.165, 32),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.55,
      }),
    );
    primaryMarker.add(tcaRing);

    scene.add(primaryMarker);
    scene.add(debrisMarker);
    scene.add(maneuverMarker);

    threeRef.current = {
      scene,
      camera,
      renderer,
      controls,
      orbitGroup,
      primaryMarker,
      debrisMarker,
      maneuverMarker,
      tcaRing,
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, entry.contentRect.width);
      const h = Math.max(1, entry.contentRect.height);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);
    renderer.setSize(width, height, false);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      controls.update();
      tcaRing.lookAt(camera.position);
      renderer.render(scene, camera);
    };
    renderLoop();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeObject3D(scene);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      threeRef.current = null;
    };
  }, []);

  // Rebuild orbital lines, burn marker, and TCA risk envelope when scenario or scale mode changes
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;

    while (ctx.orbitGroup.children.length > 0) {
      const child = ctx.orbitGroup.children[0];
      ctx.orbitGroup.remove(child);
      disposeObject3D(child);
    }

    if (!orbitScene) return;

    const divScale = cameraMode === 'tca_closeup' || !amplifyDivergence ? 1 : VISUAL_DIV_FACTOR;

    // Secondary catalog background orbits
    for (const sec of orbitScene.otherSecondaries) {
      const pts = sec.trajectory.states.map(
        (s) => new THREE.Vector3(...eciKmToThreeCoords(s.positionKm)),
      );
      if (pts.length >= 2) {
        ctx.orbitGroup.add(buildLine(pts, 0x64748b, 0.3));
      }
    }

    // Primary nominal orbit (Orbital Cyan)
    const primaryPts = orbitScene.primaryNominal.states.map(
      (s) => new THREE.Vector3(...eciKmToThreeCoords(s.positionKm)),
    );
    if (primaryPts.length >= 2) {
      ctx.orbitGroup.add(buildLine(primaryPts, 0x38bdf8, 0.88));
    }

    // Primary closest-threat debris orbit (Signal Red)
    const threatPts = orbitScene.primaryThreat.states.map(
      (s) => new THREE.Vector3(...eciKmToThreeCoords(s.positionKm)),
    );
    if (threatPts.length >= 2) {
      ctx.orbitGroup.add(buildLine(threatPts, 0xef4444, 0.88));
    }

    // Maneuver trajectory & burn impulse marker
    if (orbitScene.maneuver) {
      const { candidate, burnState, postBurn, nominalMatched } = orbitScene.maneuver;
      const isPass = candidate.secondaryCheckStatus === 'PASS';
      const maneuverColor = isPass ? 0x10b981 : 0xf59e0b;

      const maneuverPts: THREE.Vector3[] = [];
      for (let i = 0; i < postBurn.states.length; i++) {
        const pPost = postBurn.states[i].positionKm;
        const pNom = nominalMatched.states[i]?.positionKm ?? pPost;
        const displaced: [number, number, number] = [
          pNom[0] + (pPost[0] - pNom[0]) * divScale,
          pNom[1] + (pPost[1] - pNom[1]) * divScale,
          pNom[2] + (pPost[2] - pNom[2]) * divScale,
        ];
        maneuverPts.push(new THREE.Vector3(...eciKmToThreeCoords(displaced)));
      }
      if (maneuverPts.length >= 2) {
        ctx.orbitGroup.add(buildLine(maneuverPts, maneuverColor, 0.98));
      }

      // Burn point marker (Thrust Amber)
      const burnVec = new THREE.Vector3(...eciKmToThreeCoords(burnState.positionKm));
      const burnSize = cameraMode === 'tca_closeup' ? 0.015 : 0.13;
      const burnMarker = new THREE.Mesh(
        new THREE.OctahedronGeometry(burnSize, 0),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
      );
      burnMarker.position.copy(burnVec);
      ctx.orbitGroup.add(burnMarker);
    }

    // TCA Risk Envelope Sphere (Signal Red translucent shell + crisp wireframe)
    const tcaPosKm = interpolateEciPositionKm(orbitScene.primaryNominal, orbitScene.tcaMs);
    const tcaVec = new THREE.Vector3(...eciKmToThreeCoords(tcaPosKm));
    const envelopeRadius =
      cameraMode === 'tca_closeup'
        ? screeningThresholdKm / 1000
        : Math.max((screeningThresholdKm * divScale) / 1000, 0.14);

    const envelopeShell = new THREE.Mesh(
      new THREE.SphereGeometry(envelopeRadius, 24, 18),
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
    );
    envelopeShell.position.copy(tcaVec);
    ctx.orbitGroup.add(envelopeShell);

    const envelopeWire = new THREE.Mesh(
      new THREE.SphereGeometry(envelopeRadius, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        wireframe: true,
        transparent: true,
        opacity: 0.42,
      }),
    );
    envelopeWire.position.copy(tcaVec);
    ctx.orbitGroup.add(envelopeWire);

    // Adjust marker sizes cleanly for closeup vs globe view
    const markerScale = cameraMode === 'tca_closeup' ? 0.08 : 1;
    ctx.primaryMarker.scale.setScalar(markerScale);
    ctx.debrisMarker.scale.setScalar(markerScale);
    ctx.maneuverMarker.scale.setScalar(markerScale);
  }, [orbitScene, screeningThresholdKm, cameraMode, amplifyDivergence]);

  // Synchronize real-time satellite markers with scrubber offset
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !orbitScene) return;

    const targetMs = orbitScene.tcaMs + offsetSeconds * 1000;
    const divScale = cameraMode === 'tca_closeup' || !amplifyDivergence ? 1 : VISUAL_DIV_FACTOR;

    const nomKm = interpolateEciPositionKm(orbitScene.primaryNominal, targetMs);
    ctx.primaryMarker.position.set(...eciKmToThreeCoords(nomKm));

    const debKm = interpolateEciPositionKm(orbitScene.primaryThreat, targetMs);
    ctx.debrisMarker.position.set(...eciKmToThreeCoords(debKm));

    if (orbitScene.maneuver) {
      const isPass = orbitScene.maneuver.candidate.secondaryCheckStatus === 'PASS';
      (ctx.maneuverMarker.material as THREE.MeshBasicMaterial).color.setHex(
        isPass ? 0x10b981 : 0xf59e0b,
      );
      ctx.maneuverMarker.visible = true;

      if (targetMs <= orbitScene.maneuver.burnTimeMs) {
        ctx.maneuverMarker.position.copy(ctx.primaryMarker.position);
      } else {
        const postKm = interpolateEciPositionKm(orbitScene.maneuver.postBurn, targetMs);
        const displaced: [number, number, number] = [
          nomKm[0] + (postKm[0] - nomKm[0]) * divScale,
          nomKm[1] + (postKm[1] - nomKm[1]) * divScale,
          nomKm[2] + (postKm[2] - nomKm[2]) * divScale,
        ];
        ctx.maneuverMarker.position.set(...eciKmToThreeCoords(displaced));
      }
    } else {
      ctx.maneuverMarker.visible = false;
    }
  }, [orbitScene, offsetSeconds, cameraMode, amplifyDivergence]);

  // Focus camera toward conjunction TCA region on scenario load, mode switch, or R reset
  useEffect(() => {
    applyCameraFocus(cameraMode, orbitScene);
  }, [applyCameraFocus, cameraMode, orbitScene, resetCounter]);

  const activeCandidate = orbitScene?.maneuver?.candidate ?? null;
  const isCandidatePass = activeCandidate?.secondaryCheckStatus === 'PASS';
  const isMagnified = cameraMode === 'overview' && amplifyDivergence;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#070B12]">
      <div ref={containerRef} className="w-full h-full" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#070B12]/95">
          <div className="ephemra-panel rounded p-4 max-w-sm text-xs text-[#EF4444]">
            3D WebGL initialization failed: {webglError}
          </div>
        </div>
      )}

      {/* Top-Left Telemetry Color Legend */}
      <div className="absolute top-14 sm:top-3 left-3 ephemra-panel rounded px-2.5 py-2 flex flex-col gap-1.5 pointer-events-none max-w-[260px]">
        <div className="flex items-center gap-2 text-[11px] text-[#F1F5F9]">
          <span className="w-2 h-2 rounded-full bg-[#38BDF8] shrink-0" aria-hidden="true" />
          <span className="truncate">{primaryName}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#CBD5E1]">
          <span className="w-2 h-2 rounded-full bg-[#EF4444] shrink-0" aria-hidden="true" />
          <span className="truncate">{threatName} · TCA envelope</span>
        </div>
        {activeCandidate && (
          <>
            <div className="flex items-center gap-2 text-[11px] text-[#CBD5E1]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isCandidatePass ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">
                {isCandidatePass ? 'Verified maneuver' : 'Previewed maneuver'} (
                <span className="font-telemetry">{activeCandidate.deltaVMps.toFixed(2)} m/s</span>)
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#CBD5E1]">
              <span
                className="w-2 h-2 rotate-45 bg-[#F59E0B] shrink-0"
                aria-hidden="true"
              />
              <span>Burn point ({activeCandidate.leadOrbitsBeforeTca} orb lead)</span>
            </div>
          </>
        )}
        {isMagnified && (
          <div className="pt-1 border-t border-[#1E293B] text-[10px] font-telemetry text-[#F59E0B] leading-snug">
            Post-burn separation &amp; TCA envelope magnified 25× (visual)
          </div>
        )}
      </div>

      {/* Top-Right Camera & Scale Controls */}
      <div className="absolute top-3 right-3 flex flex-wrap items-center justify-end gap-1.5">
        <div
          className="ephemra-panel rounded p-0.5 flex items-center gap-0.5"
          role="group"
          aria-label="Camera view mode"
        >
          <button
            type="button"
            onClick={() => setCameraMode('overview')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
              cameraMode === 'overview'
                ? 'bg-[#131C2E] text-[#38BDF8] border border-[#334155]'
                : 'text-[#CBD5E1] hover:text-[#F1F5F9] border border-transparent'
            }`}
          >
            <Eye className="w-3 h-3" aria-hidden="true" />
            <span>Orbit</span>
          </button>
          <button
            type="button"
            onClick={() => setCameraMode('tca_closeup')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
              cameraMode === 'tca_closeup'
                ? 'bg-[#131C2E] text-[#EF4444] border border-[#334155]'
                : 'text-[#CBD5E1] hover:text-[#F1F5F9] border border-transparent'
            }`}
          >
            <Focus className="w-3 h-3" aria-hidden="true" />
            <span>TCA Close-Up</span>
          </button>
        </div>

        {cameraMode === 'overview' && (
          <button
            type="button"
            onClick={() => setAmplifyDivergence((v) => !v)}
            title="Toggle visual magnification of post-burn trajectory separation"
            className="ephemra-panel rounded px-2 py-1 text-[11px] font-telemetry text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-[#334155] transition-colors cursor-pointer"
          >
            {amplifyDivergence ? '25x Visual Div' : '1x True ECI'}
          </button>
        )}

        <button
          type="button"
          onClick={() => applyCameraFocus(cameraMode, orbitScene)}
          title="Reset camera toward conjunction (R)"
          className="ephemra-panel rounded px-2 py-1 inline-flex items-center gap-1 text-[11px] text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-[#334155] transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
          <span className="font-telemetry">R</span>
        </button>
      </div>

      {/* Bottom-Left Controls Hint */}
      <div className="hidden md:flex absolute bottom-3 left-3 px-2 py-1 rounded bg-[#070B12]/75 border border-[#1E293B] text-[10px] font-telemetry text-[#64748B] pointer-events-none">
        Drag orbit · Scroll zoom · Space play · T jump TCA · R reset
      </div>
    </div>
  );
}
