import type { Scene } from 'three';
import type { PoseLimits } from '../domain/camera';
import type { CameraPose, Vec3, RenderQuality } from '../domain/types';

export interface SceneLandmark {
  id: string;
  label: string;
  /** World-space reference point used for the depth diagram and focus shortcuts. */
  position: Vec3;
}

export interface SunlightVolume {
  /** Fixed in world space; shared by surface illumination, shadows and light shafts. */
  sun: import('three').DirectionalLight;
  /** Independent visible solar model linked to this source (not a second energy source). */
  model?: import('three').Group;
  /** Spotlight belonging to a street lamp or ceiling pendant, independent of the sun. */
  beam?: import('three').SpotLight;
  density: number;
  distance: number;
  groundHeight: number;
  heightFalloff: number;
}

export interface SceneInstance {
  /** Indoor counterpart of the raster hemisphere fill, sampled inside the room. */
  studioFill?: import('three').RectAreaLight;
  sky?: ReturnType<typeof import('./afternoonSky').createAfternoonSky>;
  sunlight: SunlightVolume;
  scene: Scene;
  dispose: () => void;
  setQuality?: (quality: RenderQuality) => void;
}

export interface SceneContext {
  print?: boolean;
  robin?: import('three').Group;
  portraitActor?: import('three').Group;
  renderer: import('three').WebGLRenderer;
}

export interface SceneDefinition {
  id: string;
  name: string;
  subtitle: string;
  landmarks: readonly SceneLandmark[];
  /** Sensible starting focus target for the scene. */
  defaultFocusPoint: Vec3;
  /** Default free-camera framing when the scene is opened. */
  defaultPose: CameraPose;
  /** Movement bounds specific to this scene. */
  poseLimits: PoseLimits;
  /** Camera near / far clipping planes for this scene. */
  cameraNear: number;
  cameraFar: number;
  create: (context: SceneContext) => SceneInstance;
}
