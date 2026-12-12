import { AmbientLight, Fog, PerspectiveCamera, PointLight, Scene, ShaderChunk, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';

/** Target vertical resolution of the 3D view; the canvas is upscaled with crisp pixels. */
const TARGET_HEIGHT = 360;
/** Base intensity of the light the party carries. */
export const PARTY_LIGHT = 8;

/**
 * Third-person camera rig (metres): behind and above the party, looking past it, so the heroes
 * stand in the lower part of the view and the way ahead fills the rest.
 */
const RIG = { back: 3.5, up: 4.7, ahead: 2.0, lookUp: 0.6 };
/** The party's light floats above the heroes, a little behind them (it lights their backs). */
const LIGHT_UP = 1.95;
const LIGHT_BACK = 0.35;

/** Where the camera follows: the party's formation centre and facing. */
export interface Follow {
  x: number;
  z: number;
  yaw: number;
}

/**
 * Point lights stop getting brighter closer than this (metres). Without it a door frame at the
 * party's shoulder, or a sconce right under its own torch light, burns out to flat white.
 */
const NEAR_LIGHT = 0.8;
const FALLOFF = 'float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );';
if (ShaderChunk.lights_pars_begin.includes(FALLOFF)) {
  ShaderChunk.lights_pars_begin = ShaderChunk.lights_pars_begin.replace(
    FALLOFF,
    `float distanceFalloff = 1.0 / max( pow( max( lightDistance, ${NEAR_LIGHT.toFixed(2)} ), decayExponent ), 0.01 );`,
  );
}

/** Owns the WebGL renderer, scene, camera and the party's own light. */
export class View {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(52, 1, 0.3, 40);
  readonly partyLight = new PointLight(0xffc488, PARTY_LIGHT, 14, 1.6);
  /** Camera placement (see RIG); adjustable for debugging. */
  readonly rig = { ...RIG };
  /** The camera's position on the floor plan (for culling), updated by follow(). */
  readonly ground = new Vector3();
  private readonly look = new Vector3();
  private readonly resizeObserver: ResizeObserver;
  /** Device pixels per rendered pixel. */
  pixelScale = 1;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setClearColor(0x030304);
    // Raised portcullises are cut off at the top of their frame.
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    canvas.className = 'view-canvas';
    host.prepend(canvas);

    this.scene.fog = new Fog(0x030304, 8.5, 22);
    this.scene.add(new AmbientLight(0x8090c0, 1.5));
    this.scene.add(this.partyLight);
    this.scene.add(this.camera);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  resize(): void {
    const rect = this.host.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const devW = rect.width * dpr;
    const devH = rect.height * dpr;
    const k = Math.max(1, Math.round(devH / TARGET_HEIGHT));
    this.pixelScale = k;
    const w = Math.max(1, Math.round(devW / k));
    const h = Math.max(1, Math.round(devH / k));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep horizontal FOV sane on very wide screens.
    this.camera.fov = this.camera.aspect > 2.1 ? 46 : 52;
    this.camera.updateProjectionMatrix();
  }

  /** Put the camera behind the party; `shake` jolts it (metres, random each frame). */
  follow(p: Follow, shake = 0): void {
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const j = () => (Math.random() - 0.5) * shake;
    const r = this.rig;
    this.ground.set(p.x - fx * r.back, 0, p.z - fz * r.back);
    this.camera.position.set(this.ground.x + j(), r.up + j(), this.ground.z + j());
    this.camera.lookAt(this.look.set(p.x + fx * r.ahead, r.lookUp, p.z + fz * r.ahead));
    this.partyLight.position.set(p.x - fx * LIGHT_BACK, LIGHT_UP, p.z - fz * LIGHT_BACK);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  get rendererInfo(): string {
    const i = this.renderer.info;
    return `${this.renderer.domElement.width}x${this.renderer.domElement.height} x${this.pixelScale} · ${i.render.calls} calls · ${i.render.triangles} tris`;
  }
}
