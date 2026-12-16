import { CameraMenu, useDisplay } from './CameraMenu';
import { PhotoDesk } from './PhotoDesk';
import { ShootingTools } from './ShootingTools';
import type { Setup } from '../photography/album';
import type { PortraitFrame } from '../domain/portraitFraming';
import type { Vec3 } from '../domain/types';
import { disposeScene } from '../scenes/modeling';
import { robinUrl, type Character, type Stance } from '../scenes/portraitOptions';
import { ViewfinderMeters } from './ViewfinderMeters';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { useCameraControls } from '../controls/useCameraControls';
import { formatAperture } from '../optics/calculate';
import { getLens, getSensor, minFocusMeters } from '../data/equipment';
import type { RendererStatus, SimulatorRenderer } from '../renderer/SimulatorRenderer';
import { getScene } from '../scenes/registry';
import { requestedFocusForPoint, useSimulator } from '../state/simulator';
import { Icon } from './Icon';
import { Joysticks } from './Joysticks';

const previewFailures = {
  module: ['三维预览组件加载失败', '请检查网络或本地预览服务，恢复后重新加载页面。'],
  context: ['无法创建 WebGL 2 图形上下文', '请检查浏览器的图形加速设置，或关闭其他占用显卡的页面后重试。'],
  scene: ['三维场景初始化失败', '请重试或切换场景。详细错误已记录在浏览器控制台。'],
} as const;

interface DragState {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
}

export interface PortraitControls {
  focusEyes: () => void;
  frame: (mode: PortraitFrame) => void;
}

export function Viewfinder({ sceneId, character, stance, onShoulder, portraitControls, onRestore }: {
  onRestore: (setup: Setup) => void;
  portraitControls: Ref<PortraitControls>;
  sceneId: string; character: Character | undefined; stance: Stance; onShoulder: (point?: Vec3) => void;
}) {
  const [subjectStatus, setSubjectStatus] = useState('');
  const [portraitNotice, setPortraitNotice] = useState('');
  const { state, dispatch } = useSimulator();
  const { parameters } = state;
  const {display,change} = useDisplay();
  const view = useMemo(() => ({...state.view,raw:display.raw}),[state.view,display.raw]);
  const sensor = getSensor(parameters.sensorId);
  const lens = getLens(parameters.lensId);
  const host = useRef<HTMLDivElement>(null);
  const subject = useRef<import('three').Group | null>(null);
  const engine = useRef<SimulatorRenderer | null>(null);
  const latest = useRef({ parameters, sensor, lens, view });
  latest.current = { parameters, sensor, lens, view };
  const [traceStatus, setTraceStatus] = useState('');
  const [status, setStatus] = useState<RendererStatus>('loading');
  const [failure, setFailure] = useState<keyof typeof previewFailures>('scene');
  const [attempt, setAttempt] = useState(0);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const [idle, setIdle] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const meters = display.meters;
  const samples = traceStatus.match(/(\d+) \/ (\d+)/);
  useEffect(() => {
    if (!immersive) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 2800);
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    const exit = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setImmersive(false); };
    window.addEventListener('keydown', exit);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', exit);
    };
  }, [immersive]);
  const drag = useRef<DragState | null>(null);
  const controls = useCameraControls(parameters.pose, dispatch, getScene(sceneId).poseLimits);

  useEffect(() => {
    return () => {
      engine.current?.dispose();
      engine.current = null;
      subject.current = null;
    };
  }, [sceneId, attempt]);

  useEffect(() => {
    let cancelled = false;
    if (!engine.current) setStatus('loading');
    setTraceStatus('');
    setFocusPoint(null);
    setSubjectStatus('');
    setPortraitNotice('');
    import('../renderer/SimulatorRenderer')
      .then(async ({ SimulatorRenderer: Renderer }) => {
        if (cancelled || !host.current) return;
        let actor, robin;
        if (sceneId === 'animal' && !engine.current) {
          try {
            const { perchedRobin } = await import('../scenes/perchedRobin');
            if (cancelled) return;
            robin = await perchedRobin(robinUrl, getScene(sceneId).defaultFocusPoint);
          } catch (error) {
            console.warn('Using procedural robin', error);
            if (!cancelled) setSubjectStatus('知更鸟模型加载失败，已显示简化模型');
          }
          if (cancelled || !host.current) {
            if (robin) disposeScene(robin);
            return;
          }
        }
        if (sceneId === 'portrait' && !character) {
          setSubjectStatus('未找到人物模型，请检查 models 目录并重新启动项目');
        }
        if (sceneId === 'portrait' && character) {
          setSubjectStatus('正在加载人物…');
          try {
            const { makeActor, setActorPose } = await import('../scenes/portraitActors');
            if (cancelled) return;
            const active = subject.current;
            actor = active && active.userData.character === character.id
              ? setActorPose(active, stance)
              : await makeActor(character, stance);
            if (!cancelled && actor !== active && engine.current) {
              await engine.current.preparePortrait(actor, () => cancelled);
            }
          } catch (error) {
            if (cancelled) return;
            console.warn('Portrait load failed', error);
            setSubjectStatus('人物加载失败，请切换人物或检查模型文件');
            if (engine.current) return;
          }
          if (cancelled || !host.current) {
            if (actor) disposeScene(actor);
            return;
          }
          if (actor) setSubjectStatus('');
        }
        try {
          const instance = engine.current ?? new Renderer(host.current, getScene(sceneId), setStatus, setTraceStatus, actor, robin);
          if (engine.current && actor) instance.replacePortrait(actor);
          engine.current = instance;
          subject.current = actor ?? null;
          onShoulder(actor?.userData.shoulder);
          (window as unknown as { __engine?: InstanceType<typeof Renderer> }).__engine = instance;
          const current = latest.current;
          instance.update(
            current.parameters,
            current.sensor,
            current.lens,
            current.view,
          );
        } catch (error) {
          console.error('Unable to start the 3D preview', error);
          if (engine.current) {
            engine.current.dispose();
            engine.current = null;
            subject.current = null;
          } else {
            if (actor) disposeScene(actor);
            if (robin) disposeScene(robin);
          }
          setFailure(error instanceof Error && error.message.startsWith('Error creating WebGL context')
            ? 'context' : 'scene');
          setStatus('unavailable');
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error('Unable to load the 3D preview module', error);
          setFailure('module');
          setStatus('unavailable');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sceneId, character, stance, onShoulder, attempt]);

  useEffect(() => {
    engine.current?.update(parameters, sensor, lens, view);
  }, [parameters, sensor, lens, view]);

  useEffect(() => {
    if (focusPoint) {
      const timer = setTimeout(() => setFocusPoint(null), 1400);
      return () => clearTimeout(timer);
    }
  }, [focusPoint]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      controls.dolly(-event.deltaY * 0.0016);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [controls]);

  useEffect(() => {
    if (!portraitNotice) return;
    const timer = setTimeout(() => setPortraitNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [portraitNotice]);

  useImperativeHandle(portraitControls, () => {
    function loadedPortrait() {
      const actor = subject.current;
      return status === 'ready' && actor?.userData.character === character?.id &&
        actor?.userData.stance === stance.id ? actor : null;
    }
    return {
      focusEyes() {
        const actor = loadedPortrait();
        if (!actor || !engine.current) return;
        const hit = engine.current.focusPortraitEyes(actor);
        if (!hit) {
          setPortraitNotice('当前画面看不到虹膜');
          return;
        }
        const distance = requestedFocusForPoint(parameters, hit.point);
        if (distance === null || distance < minFocusMeters(lens, parameters.focalLengthMm)) {
          setPortraitNotice('当前镜头无法在这个位置对焦');
          return;
        }
        setPortraitNotice('');
        dispatch({ type: 'focusAtPoint', point: hit.point });
        setFocusPoint(hit.marker);
      },
      frame(mode) {
        const actor = loadedPortrait();
        if (!actor || !engine.current) return;
        const result = engine.current.framePortrait(actor, mode, parameters, sensor, lens, getScene(sceneId).poseLimits);
        if (!result) {
          setPortraitNotice(lens.kind === 'fisheye' || parameters.tiltDeg !== 0
            ? '构图预设需要普通透视或平移镜头'
            : '当前焦段在场景内无法完成这个构图');
          return;
        }
        setPortraitNotice('');
        setFocusPoint(null);
        dispatch({ type: 'pose', ...result });
      },
    };
  }, [character, dispatch, lens, parameters, portraitControls, sceneId, sensor, stance, status]);

  const pose = parameters.pose;
  const poseLabel = `x ${pose.x.toFixed(2)} · y ${pose.y.toFixed(2)} · z ${pose.z.toFixed(2)} · ${Math.round(pose.yawDeg)}°`;

  const releaseFocus = (event: React.PointerEvent<HTMLDivElement>, state: DragState) => {
    if (state.moved || status !== 'ready') return;
    const hit = engine.current?.focusAt(event.clientX, event.clientY);
    if (!hit) return;
    dispatch({ type: 'focusAtPoint', point: hit.point });
    const rect = event.currentTarget.getBoundingClientRect();
    setFocusPoint({
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    });
  };

  return (
    <div data-info={display.info} data-idle={idle} className={`viewfinder-module${immersive ? " immersive" : ""}`}>
      <div className="viewer-toolbar">
        <div className="live-label">
          <span className={status === 'ready' ? 'status-dot' : 'status-dot muted'} />
          <span>{view.renderMode === 'webgpu' ? 'WebGPU 取景' : view.renderMode === 'pathtraced' ? '光追取景' : view.renderMode === 'multiframe' ? '多帧取景' : '实时取景'}</span>
          <span className="toolbar-divider" />
          <span className="toolbar-caption">
            {sensor.shortName} · {(sensor.widthMm / sensor.heightMm).toFixed(2)}:1
          </span>
        </div>
        <div className="viewer-tools">
          <button className="tool-button" aria-label="对焦音效" aria-pressed={view.focusSound}
            title={view.focusSound ? '关闭对焦音效' : '开启对焦音效'}
            onClick={() => dispatch({ type: 'view', patch: { focusSound: !view.focusSound } })}>
            <Icon name={view.focusSound ? 'sound' : 'muted'} size={16} />
            <span>音效</span>
          </button>
          <button
            className="tool-button"
            aria-label="三分构图线"
            aria-pressed={view.grid}
            onClick={() => dispatch({ type: 'view', patch: { grid: !view.grid } })}
          >
            <Icon name="grid" size={16} />
            <span>构图线</span>
          </button>
          <button
            className="tool-button"
            aria-label="景深预览"
            aria-pressed={view.depthOfField}
            onClick={() => dispatch({ type: 'view', patch: { depthOfField: !view.depthOfField } })}
          >
            <Icon name="aperture" size={16} />
            <span>景深预览</span>
          </button>
          <button
            className="tool-button"
            aria-label="虚拟摇杆"
            aria-pressed={view.touchControls}
            onClick={() =>
              dispatch({ type: 'view', patch: { touchControls: !view.touchControls } })
            }
          >
            <Icon name="joystick" size={16} />
            <span>摇杆</span>
          </button>
          <button
            className="tool-button"
            aria-label="复位机位"
            onClick={() => dispatch({ type: 'resetCamera' })}
          >
            <Icon name="reset" size={16} />
            <span>复位</span>
          </button>
          <button className="tool-button" aria-label="测光辅助" title="直方图、俯仰角与曝光标尺"
            aria-pressed={meters} onClick={() => change({meters:!meters})}><Icon name="meter" size={16} /><span>测光</span></button>
          <CameraMenu display={display} change={change} />
          <button className="tool-button" aria-label="沉浸取景" title="沉浸取景 · Esc 退出"
            aria-pressed={immersive} onClick={() => setImmersive(!immersive)}>
            <Icon name={immersive ? 'close' : 'expand'} size={17} />
          </button>
        </div>
      </div>
      <div className="viewer-stage">
        <div
          className="image-frame"
          data-testid="image-frame"
          style={{ aspectRatio: sensor.widthMm / sensor.heightMm, "--aspect": sensor.widthMm / sensor.heightMm } as React.CSSProperties}
        >
          <div
            className="canvas-host"
            style={{filter:display.brightness || display.contrast
              ? `brightness(${1+display.brightness*.09}) contrast(${1+display.contrast*.08})` : undefined}}
            ref={host}
            data-testid="canvas-host"
            data-status={status}
            onPointerDown={(event) => {
              if (event.button !== 0 || status !== 'ready') return;
              drag.current = {
                id: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                lastX: event.clientX,
                lastY: event.clientY,
                moved: false,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const state = drag.current;
              if (!state || state.id !== event.pointerId) return;
              const dx = event.clientX - state.lastX;
              const dy = event.clientY - state.lastY;
              if (
                !state.moved &&
                Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 5
              )
                state.moved = true;
              if (!state.moved) return;
              engine.current?.noteMotion();
              controls.nudge(-dx * 0.14, -dy * 0.12);
              state.lastX = event.clientX;
              state.lastY = event.clientY;
            }}
            onPointerUp={(event) => {
              const state = drag.current;
              if (!state || state.id !== event.pointerId) return;
              drag.current = null;
              releaseFocus(event, state);
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          />
          {status !== 'ready' && (
            <div className="viewer-fallback" role="status">
              <Icon name="camera" size={36} />
              <strong>
                {status === 'loading'
                  ? '正在布置场景…'
                  : status === 'lost'
                    ? '图形连接暂时中断'
                    : previewFailures[failure][0]}
              </strong>
              <p>
                {status === 'loading'
                  ? '准备场景、材质与光线'
                  : status === 'lost'
                    ? '等待浏览器恢复 WebGL，光学计算仍可使用。'
                    : previewFailures[failure][1] + '光学计算与参数调整仍然可用。'}
              </p>
              {status === 'unavailable' && (
                <button type="button" onClick={() => {
                  // A failed dynamic import can remain cached for the life of the document.
                  if (failure === 'module') window.location.reload();
                  else setAttempt(value => value + 1);
                }}>{failure === 'module' ? '重新加载页面' : '重试三维预览'}</button>
              )}
            </div>
          )}
          {(subjectStatus || portraitNotice) && status === 'ready' && (
            <div className="subject-status" role="status">{subjectStatus || portraitNotice}</div>
          )}
          {view.grid && (
            <div className="composition-grid" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
          <div className="frame-corners" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="frame-label">
            <span className="frame-dot" />
            {view.depthOfField ? 'DOF ON' : 'DOF OFF'}{display.raw && ' · RAW+PNG'}
            <span className="frame-mode">{parameters.constantExposure ? 'CE' : 'EV'}</span>
          </div>
          {traceStatus && <div className="trace-status" role="status"
            data-complete={!!samples && samples[1] === samples[2]}>
            {traceStatus}
            {samples && <progress value={Number(samples[1])} max={Number(samples[2])} />}
          </div>}
          {(meters || display.zebra > 0) && status === 'ready' && engine.current && <ViewfinderMeters renderer={engine.current} meters={meters} zebra={display.zebra} />}
          <div className="center-focus" aria-hidden="true">
            +
          </div>
          {focusPoint && (
            <div
              className="focus-point"
              style={{ left: `${focusPoint.x}%`, top: `${focusPoint.y}%` }}
              aria-hidden="true"
            />
          )}
          {view.touchControls && <Joysticks controls={controls} />}
          <div className="viewfinder-readout">
            <span>
              {parameters.focalLengthMm.toFixed(Number.isInteger(parameters.focalLengthMm) ? 0 : 1)}
              <small>mm</small>
            </span>
            <span>f/{formatAperture(parameters.aperture)}</span>
            <span>
              {parameters.focusDistanceM === Infinity ? '∞' : parameters.focusDistanceM.toFixed(2)}
              <small>m</small>
            </span>
            <span className="hud-exposure">
              {parameters.shutterSeconds >= 1 ? parameters.shutterSeconds + 's' : '1/' + Math.round(1 / parameters.shutterSeconds)}
              {'  '}ISO {parameters.iso}
            </span>
            <span className="readout-manual">M</span>
          </div>
        </div>
      </div>
      <PhotoDesk shutterSound={display.shutterSound} setup={{state:{...state,view},character: character?.id,stance: stance.id}} engine={engine} restore={onRestore}
        ready={status === 'ready' && (sceneId !== 'portrait' || !subjectStatus)}>
        <ShootingTools key={sceneId} engine={engine} portrait={mm => {
          const next = getLens('prime-' + mm);
          const actor = subject.current;
          if (!actor || !engine.current) return;
          const result = engine.current.framePortrait(actor, 'half', { ...parameters, focalLengthMm:mm,
            shiftX:0, shiftY:0, tiltDeg:0 }, sensor, next, getScene(sceneId).poseLimits);
          if (!result) { setPortraitNotice('这个焦段无法在此场景完成半身构图'); return; }
          dispatch({ type:'parameters', patch:{ lensId: next.id, focalLengthMm:mm } });
          dispatch({ type:'pose', ...result });
        }} />
      </PhotoDesk>
      <div className="viewer-bottom">
        <span>
          <Icon name="move" size={14} />
          {view.touchControls
            ? '左摇杆移动 · 右摇杆转向 · 点按对焦'
            : 'WASD 移动 · J/K 转向 · 拖拽环视 · 滚轮推拉 · 回车拍照'}
        </span>
        <span className="camera-hud" data-testid="camera-pose" data-x={pose.x.toFixed(3)} data-y={pose.y.toFixed(3)} data-z={pose.z.toFixed(3)} data-yaw={pose.yawDeg.toFixed(3)} data-pitch={pose.pitchDeg.toFixed(3)}>
          {poseLabel}
        </span>
      </div>
    </div>
  );
}
