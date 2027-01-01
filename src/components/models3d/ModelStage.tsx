import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Material3D } from "../../features/models3d/spec";

export interface StageOptions { clip: string; playing: boolean; speed: number; grid: boolean; bones: boolean; wire: boolean; spin: boolean }

/** Same two flat tones as lemon3d's render, with a light that follows the camera. */
function toon(m: Material3D): THREE.Material {
  const mat = new THREE.MeshToonMaterial({ color: m.color });
  const shade = new THREE.Color(m.shade);
  mat.onBeforeCompile = (s) => {
    s.uniforms.uShade = { value: shade };
    s.fragmentShader = s.fragmentShader
      .replace("void main() {", "uniform vec3 uShade;\nvoid main() {")
      .replace("#include <opaque_fragment>", "#include <opaque_fragment>\nfloat lit = smoothstep(0.03, 0.07, dot(normalize(normal), normalize(vec3(-0.45, 0.6, 0.75))));\ngl_FragColor = vec4(mix(uShade, diffuse, lit), 1.0);");
  };
  return mat;
}

function material(m: Material3D, old: THREE.Material): THREE.Material {
  if (m.kind === "toon") return toon(m);
  if (m.kind === "base") { // the asset's own material (texture, transparency), lit in two tones
    const src = old as THREE.MeshStandardMaterial;
    const mat = new THREE.MeshToonMaterial({ map: src.map, color: src.color, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest, side: src.side, vertexColors: src.vertexColors });
    mat.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "#include <opaque_fragment>\ngl_FragColor = vec4(diffuseColor.rgb * mix(0.4, 1.0, smoothstep(0.03, 0.07, dot(normalize(normal), normalize(vec3(-0.45, 0.6, 0.75))))), diffuseColor.a);");
    };
    return mat;
  }
  if (m.kind === "image") {
    const { map, transparent } = old as THREE.MeshStandardMaterial;
    return new THREE.MeshBasicMaterial({ map, transparent, side: THREE.DoubleSide });
  }
  return new THREE.MeshBasicMaterial({ color: m.color });
}

function dispose(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    (o.geometry as THREE.BufferGeometry).dispose();
    for (const m of [o.material].flat() as THREE.MeshBasicMaterial[]) { m.map?.dispose(); m.dispose(); }
  });
}

/** Interactive view of the built .glb: orbit, animations, skeleton and wireframe. */
export default function ModelStage({ url, frameKey, materials, options, onError }: { url: string; frameKey: string; materials: Material3D[]; options: StageOptions; onError: (e: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const opts = useRef(options);
  opts.current = options;
  const fail = useRef(onError);
  fail.current = onError;
  const api = useRef<{ load: (url: string, key: string, mats: Material3D[]) => void; apply: () => void } | null>(null);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) {
      fail.current(`Este equipo no puede mostrar 3D: ${String(e)}`);
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.append(renderer.domElement);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 500);
    const orbit = new OrbitControls(cam, renderer.domElement);
    orbit.enableDamping = true;
    const grid = new THREE.GridHelper(20, 20, 0x8a8f9a, 0x4a4e57);
    scene.add(grid);

    let model: THREE.Object3D | null = null;
    let bones: THREE.SkeletonHelper | null = null;
    let mixer: THREE.AnimationMixer | null = null;
    let clips: THREE.AnimationClip[] = [];
    let current = "";
    let framed = "";
    let turn = 0;
    let dead = false;

    const apply = () => {
      const o = opts.current;
      grid.visible = o.grid;
      if (bones) bones.visible = o.bones;
      model?.traverse((x) => { if (x instanceof THREE.Mesh) for (const m of [x.material].flat() as THREE.MeshBasicMaterial[]) m.wireframe = o.wire; });
      if (mixer && o.clip !== current) {
        current = o.clip;
        mixer.stopAllAction();
        const c = clips.find((k) => k.name === o.clip);
        if (c) mixer.clipAction(c).reset().play();
        else model?.traverse((x) => { if (x instanceof THREE.SkinnedMesh) x.skeleton.pose(); });
      }
    };

    const frame = (key: string) => {
      if (!model || framed === key) return; // rebuilding keeps the user's point of view
      framed = key;
      const box = new THREE.Box3().setFromObject(model);
      const c = box.getCenter(new THREE.Vector3());
      const r = Math.max(0.05, box.getSize(new THREE.Vector3()).length() / 2);
      orbit.target.copy(c);
      cam.position.copy(c).add(new THREE.Vector3(0.55, 0.22, 1).normalize().multiplyScalar((r / Math.sin((cam.fov / 2) * (Math.PI / 180))) * 1.02));
      cam.near = r / 100;
      cam.far = r * 100;
      cam.updateProjectionMatrix();
    };

    const loader = new GLTFLoader();
    const load = (u: string, key: string, mats: Material3D[]) => {
      turn += 1;
      const mine = turn;
      loader.loadAsync(u).then((g) => {
        if (dead || mine !== turn) return dispose(g.scene);
        if (model) { scene.remove(model); dispose(model); }
        if (bones) { scene.remove(bones); bones.dispose(); }
        const byName = new Map(mats.map((m) => [m.name, m]));
        const made = new Map<string, THREE.Material>();
        g.scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          o.frustumCulled = false; // animated meshes leave their rest-pose bounds
          const old = o.material as THREE.Material;
          const spec = byName.get(old.name);
          if (!spec) return;
          let m = made.get(old.name);
          if (!m) made.set(old.name, (m = material(spec, old)));
          o.material = m;
        });
        model = g.scene;
        scene.add(model);
        clips = g.animations;
        mixer = new THREE.AnimationMixer(model);
        current = "";
        bones = clips.length ? new THREE.SkeletonHelper(model) : null;
        if (bones) scene.add(bones);
        frame(key);
        apply();
        fail.current("");
      }, (e: unknown) => { if (!dead && mine === turn) fail.current(`No se pudo abrir el modelo: ${e instanceof Error ? e.message : String(e)}`); });
    };
    api.current = { load, apply };

    const resize = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    });
    resize.observe(el);
    let last = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const o = opts.current;
      if (o.playing) mixer?.update(dt * o.speed);
      orbit.autoRotate = o.spin;
      orbit.autoRotateSpeed = 4;
      orbit.update(dt);
      renderer.render(scene, cam);
    });
    return () => {
      dead = true;
      api.current = null;
      resize.disconnect();
      renderer.setAnimationLoop(null);
      orbit.dispose();
      if (model) dispose(model);
      bones?.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => { api.current?.load(url, frameKey, materials); }, [url, frameKey, materials]);
  useEffect(() => { api.current?.apply(); }, [options]);
  return <div ref={host} className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,#5b606b,#2b2e35_75%)] [&>canvas]:block" role="img" aria-label="Vista 3D del modelo" />;
}
