import { AmbientLight, Fog, PerspectiveCamera, PointLight, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import type { CameraPose } from '../game/PartyMover';

/** Target vertical resolution of the 3D view; the canvas is upscaled with crisp pixels. */
const TARGET_HEIGHT = 360;
/** Base intensity of the light the party carries. */
export const PARTY_LIGHT = 7;

/** Owns the WebGL renderer, scene, camera and the party's own light. */
export class View {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(62, 1, 0.05, 40);
  readonly partyLight = new PointLight(0xffc488, PARTY_LIGHT, 13, 1.6);
  private readonly resizeObserver: ResizeObserver;
  /** Device pixels per rendered pixel. */
  pixelScale = 1;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setClearColor(0x030304);
    const canvas = this.renderer.domElement;
    canvas.className = 'view-canvas';
    host.prepend(canvas);

    this.scene.fog = new Fog(0x030304, 4, 20);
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
    this.camera.fov = this.camera.aspect > 2.1 ? 54 : 62;
    this.camera.updateProjectionMatrix();
  }

  setPose(p: CameraPose): void {
    this.camera.position.set(p.x, p.y, p.z);
    this.camera.rotation.set(0, p.yaw, 0);
    // The party's light floats just above and in front of the eyes.
    const fwd = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    this.partyLight.position.set(p.x + fwd.x * 0.3, p.y + 0.35, p.z + fwd.z * 0.3);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  get rendererInfo(): string {
    const i = this.renderer.info;
    return `${this.renderer.domElement.width}x${this.renderer.domElement.height} x${this.pixelScale} · ${i.render.calls} calls · ${i.render.triangles} tris`;
  }
}
