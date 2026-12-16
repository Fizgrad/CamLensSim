import { useEffect, useMemo, useRef, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { DepthDiagram } from './components/DepthDiagram';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { OpticsReadout } from './components/OpticsReadout';
import { Viewfinder, type PortraitControls } from './components/Viewfinder';
import { ReferenceDialog } from './components/ReferenceDialog';
import { RENDER_QUALITY, RENDER_QUALITY_ORDER } from './data/renderQuality';
import { portraitFrames } from './domain/portraitFraming';
import type { RenderQuality, Vec3 } from './domain/types';
import { getLens, getSensor } from './data/equipment';
import { calculateOptics } from './optics/calculate';
import { SCENES, getScene } from './scenes/registry';
import { characters, stances, supportsOpenArms } from './scenes/portraitOptions';
import { useSimulator } from './state/simulator';

export function App() {
  const { state, dispatch } = useSimulator();
  const [character, setCharacter] = useState(characters[0]);
  const [shoulder, setShoulder] = useState<Vec3>();
  const portraitControls = useRef<PortraitControls>(null);
  const focusEyes = () => portraitControls.current?.focusEyes();
  const [stance, setStance] = useState(stances[0]);
  const [help, setHelp] = useState(false);
  const [reference, setReference] = useState(false);
  const optics = useMemo(
    () =>
      calculateOptics(
        state.parameters,
        getSensor(state.parameters.sensorId),
        getLens(state.parameters.lensId),
      ),
    [state.parameters],
  );
  const scene = getScene(state.sceneId);
  const sceneIndex = Math.max(0, SCENES.findIndex((item) => item.id === scene.id));
  useEffect(() => {
    if (window.matchMedia('(pointer: coarse)').matches) {
      dispatch({ type: 'view', patch: { touchControls: true } });
    }
  }, [dispatch]);
  return (
    <>
      <header className="app-header">
        <a className="brand" href="#main" aria-label="CamLensSim 首页">
          <span className="brand-mark">
            <Icon name="aperture" size={27} />
          </span>
          <div>
            <span className="brand-name">
              CamLens<span>Sim</span>
            </span>
            <span className="brand-subtitle">摄影光学实验室</span>
          </div>
          <span className="version-tag">LAB 0.3</span>
        </a>
        <nav className="scene-strip" aria-label="场景快选">
          {SCENES.map(item => (
            <button key={item.id} aria-pressed={item.id === scene.id} aria-label={`切换到${item.name}`}
              onClick={() => dispatch({ type: 'scene', id: item.id })}>
              <img alt="" src={`${import.meta.env.BASE_URL}scenes/${item.id}.jpg`} />
              <span>{item.name}</span>
            </button>
          ))}
        </nav>
        <div className="header-right">
          <button
            className="header-button"
            aria-label="重置参数"
            onClick={() => dispatch({ type: 'reset' })}
          >
            <Icon name="reset" size={16} />
            <span>重置参数</span>
          </button>
          <button className="help-button" aria-label="使用帮助" onClick={() => setHelp(true)}>
            <Icon name="help" size={19} />
          </button>
        </div>
      </header>
      <main id="main" className="app-main">
        <h1 className="sr-only">摄影光学实验室</h1>
        <div className="workspace">
          <div className="workspace-center">
            <div className="scene-heading">
              <div>
                <span className="scene-number">{String(sceneIndex + 1).padStart(2, '0')} /</span>
                <h2 className="sr-only">{scene.name}</h2>
                <label className="current-scene">
                  <span className="sr-only">选择场景</span>
                  <select
                    value={state.sceneId}
                    onChange={(event) => dispatch({ type: 'scene', id: event.target.value })}
                  >
                    {SCENES.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevron" size={15} />
                </label>
                <span className="scene-subtitle">{scene.subtitle}</span>
              </div>
              <div className="scene-actions">
                <button className="tool-button reference-button" aria-label="查看场景参考图" onClick={() => setReference(true)}>
                  <Icon name="camera" size={15} /><span>参考图</span>
                </button>
                <label className="quality-control">
                  <span>模式</span>
                  <select aria-label="渲染模式" value={state.view.renderMode}
                    onChange={event => dispatch({ type: 'view', patch: { renderMode: event.target.value as typeof state.view.renderMode } })}>
                    <option value="realtime">实时</option>
                    <option value="multiframe">多帧</option>
                    <option value="pathtraced">光追</option>
                    <option value="webgpu">WebGPU 光追（实验）</option>
                  </select>
                </label>
                <label className="quality-control">
                  <span>画质</span>
                  <select
                    aria-label="渲染质量"
                    value={state.view.quality}
                    onChange={(event) =>
                      dispatch({
                        type: 'view',
                        patch: { quality: event.target.value as RenderQuality },
                      })
                    }
                  >
                    {RENDER_QUALITY_ORDER.map(quality => (
                      <option key={quality} value={quality}>
                        {RENDER_QUALITY[quality].label}（{Math.round(RENDER_QUALITY[quality].resolutionScale * 100)}%）
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {scene.id === 'portrait' && character && (
              <div className="portrait-controls" role="group" aria-label="人像设置">
                <label className="quality-control">
                  <span>人物</span>
                  <select aria-label="选择人物" value={character.id}
                    onChange={e => {
                      const next = characters.find(item => item.id === e.target.value)!;
                      if (next.id !== character.id) setShoulder(undefined);
                      setCharacter(next);
                      if (stance.id === 'open' && !supportsOpenArms(next.id)) setStance(stances[0]);
                    }}>
                    {characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <label className="quality-control">
                  <span>姿势</span>
                  <select aria-label="选择姿势" value={stance.id}
                    onChange={e => {
                      if (e.target.value !== stance.id) setShoulder(undefined);
                      setStance(stances.find(item => item.id === e.target.value)!);
                    }}>
                    {stances.filter(item => item.id !== 'open' || supportsOpenArms(character.id))
                      .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <div className="portrait-frames" role="group" aria-label="人像构图">
                  {portraitFrames.map(frame => (
                    <button key={frame.id} type="button" className="tool-button" disabled={!shoulder}
                      onClick={() => portraitControls.current?.frame(frame.id)}>{frame.label}</button>
                  ))}
                </div>
                <button className="tool-button portrait-eye" disabled={!shoulder} onClick={focusEyes}>
                  眼部对焦
                </button>
              </div>
            )}
            <Viewfinder sceneId={state.sceneId} character={character} stance={stance} onShoulder={setShoulder} portraitControls={portraitControls}
              onRestore={setup => {
                const next = characters.find(c => c.id === setup.character) ?? characters[0];
                setCharacter(next);
                setStance(stances.find(s => s.id === setup.stance) ?? stances[0]);
                dispatch({ type: 'restore', state: setup.state });
              }} />
            <OpticsReadout optics={optics} />
            <DepthDiagram optics={optics} sceneId={state.sceneId} shoulder={shoulder} focusEyes={focusEyes} />
            <div className="learning-note">
              <span className="note-icon">
                <Icon name="aperture" size={19} />
              </span>
              <div>
                <strong>试一试：切换场景，再换上 600mm 或鱼眼镜头</strong>
                <p>每个场景都有独立的光源；移轴、鱼眼、折返会改变成像方式。</p>
              </div>
              <button aria-label="了解光圈与景深" onClick={() => setHelp(true)}>
                <Icon name="arrow" size={18} />
              </button>
            </div>
          </div>
          <ControlPanel />
        </div>
      </main>
      <footer className="app-footer">
        <span>
          CamLensSim<span className="footer-separator">/</span>一个开放的摄影实验室
        </span>
        <span>
          薄透镜光学计算<span className="footer-dot">·</span>屏幕空间景深近似
        </span>
      </footer>
      <ReferenceDialog open={reference} sceneId={scene.id} onClose={() => setReference(false)} />
      <HelpDialog open={help} onClose={() => setHelp(false)} />
    </>
  );
}
