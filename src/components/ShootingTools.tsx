import { useEffect, useState, type RefObject } from 'react';
import { getLens, getSensor, minFocusMeters } from '../data/equipment';
import { calculateOptics } from '../optics/calculate';
import { getScene } from '../scenes/registry';
import { requestedFocusForPoint, useSimulator, type SimulatorState } from '../state/simulator';
import type { SimulatorRenderer } from '../renderer/SimulatorRenderer';
import type { ViewSettings } from '../domain/types';
import { Icon } from './Icon';
import { pendulumPosition, period } from '../photography/sampling';

export function ShootingTools({ engine, portrait }: {
  engine: RefObject<SimulatorRenderer | null>; portrait: (mm: number) => void;
}) {
  const { state, dispatch } = useSimulator();
  const { sceneId, view, parameters: p } = state;
  const [panel, setPanel] = useState<'light'|'practice'>();
  const [detail, setDetail] = useState<string>();
  useEffect(() => setDetail(undefined), [p,view,panel]);
  const [note, setNote] = useState('');
  const [previous, undo] = useState<SimulatorState>();
  const [dismissed, dismiss] = useState('');
  const [playing, play] = useState(false);
  const lens = getLens(p.lensId), sensor = getSensor(p.sensorId);
  const scene = getScene(sceneId);
  const distance = requestedFocusForPoint(p, scene.defaultFocusPoint);
  const near = minFocusMeters(lens, p.focalLengthMm);
  const bird = sceneId === 'animal';
  const warning = bird && distance !== null && distance > 0 && distance < near && dismissed !== lens.id;
  const patch = (changes: Partial<ViewSettings>) => dispatch({type:'view', patch:changes});
  const motion = view.motionTime !== undefined;
  useEffect(() => { dismiss(''); setNote(''); undo(undefined); }, [lens.id, sensor.id]);
  useEffect(() => {
    if (!playing || !motion || view.renderMode !== 'realtime') { play(false); return; }
    let frame = 0, last = 0;
    const origin = performance.now(), initial = view.motionTime ?? 0;
    function tick(now: number) {
      if (now - last > 33) {
        dispatch({type:'view', patch:{motionTime:(initial + (now - origin) / 1000) % period}});
        last = now;
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, motion, view.renderMode, dispatch]);
  function frameBird() {
    const result = engine.current?.frameBird(scene,p,sensor,lens);
    if (!result) { setNote('当前画幅、焦段或遮挡限制了构图，请缩短焦距或换普通镜头。'); return; }
    undo(state);
    dispatch({ type:'pose', ...result });
    dispatch({type:'parameters',patch:{focusTracking:true}});
    setNote('');
    dismiss('');
  }
  const labels = {indoor:'快门练习', animal:'鸟眼构图', portrait:'焦段对比', outdoor:'景深练习'};
  return <>
    <div className="shoot-tools">
      <button aria-pressed={panel === 'light'} onClick={() => setPanel(panel === 'light' ? undefined : 'light')}>
        <Icon name="sun" size={15}/>布光</button>
      <button aria-pressed={panel === 'practice'} onClick={() => setPanel(panel === 'practice' ? undefined : 'practice')}>
        {labels[sceneId as keyof typeof labels]}</button>
    </div>
    {(warning || note || previous) && <div className="shoot-hint">
      {note || (warning ? '鸟眼距相机 ' + distance.toFixed(2) + ' m，最近对焦 ' + near.toFixed(2) + ' m' : '已按鸟眼重新构图')}
      {warning && <><button onClick={frameBird}>退后并重新构图</button>
        <button onClick={() => {dismiss(lens.id);setNote('');}}>保留机位</button></>}
      {previous && <button onClick={() => {dispatch({type:'restore',state:previous});undo(undefined);setNote('');}}>撤销构图</button>}
      {note && <button onClick={() => setNote('')}>关闭提示</button>}
    </div>}
    {panel && <div className="shoot-options">
      {panel === 'light' ? <>
        {(['original','front','side','back'] as const).map((light,i) =>
          <button key={light} aria-pressed={(view.light ?? 'original') === light} onClick={() => patch({light})}>
            {['原场景','顺光','侧光','逆光'][i]}</button>)}
        <label>补光 <input type="range" min={0} max={100} step={5} value={(view.fill ?? 0)*100}
          onChange={e => patch({fill:e.target.valueAsNumber/100})}/>{Math.round((view.fill ?? 0)*100)}%</label>
      </> : bird ? <>
        <button onClick={frameBird}>全身入画</button>
        <button onClick={() => dispatch({type:'focusAtPoint',point:scene.defaultFocusPoint})}>对焦鸟眼</button>
        <button aria-pressed={!!detail} onClick={() => {
          try { setDetail(detail ? undefined : engine.current?.eyeDetail(scene.defaultFocusPoint)); setNote(''); }
          catch (error) { if (error instanceof Error) setNote(error.message); }
        }}>鸟眼放大</button>
        {detail && <button className="eye-detail" onClick={() => setDetail(undefined)} aria-label="关闭鸟眼放大">
          <img src={detail} alt="鸟眼局部" /><span>128 × 128 px · 点按关闭</span>
        </button>}
        <span>切换长焦后重新构图，比较背景虚化。</span>
      </> : sceneId === 'portrait' ? <>
        {[35,50,85].map(mm => <button key={mm} onClick={() => portrait(mm)}>{mm} mm</button>)}
        <span>保持半身构图，观察五官与背景比例。</span>
      </> : sceneId === 'outdoor' ? <>
        <button onClick={() => dispatch({type:'focusDistance',value:calculateOptics(p,sensor,lens).hyperfocalM})}>对焦超焦距</button>
        <button onClick={() => dispatch({type:'focusDistance',value:Infinity})}>远山 · ∞</button>
        <span>各拍一张，放大比较近处花草。</span>
      </> : <>
        <button aria-pressed={motion} onClick={() => {
          play(false); patch({ motionTime: motion ? undefined : 0, followMotion:false, renderMode:motion?'realtime':'multiframe' });
        }}>{motion ? '移除摆锤' : '加入摆锤'}</button>
        {motion && <>
          <button onClick={() => {
            patch({renderMode:playing?'multiframe':'realtime'});play(!playing);
          }}>{playing ? '暂停并合成' : '播放'}</button>
          <button onClick={() => {play(false);patch({motionTime:0,renderMode:'multiframe'});}}>回到中点</button>
          <button onClick={() => dispatch({type:'focusAtPoint',point:pendulumPosition(view.motionTime ?? 0)})}>对焦摆锤</button>
          <button aria-pressed={!!view.followMotion} onClick={() => patch({followMotion:!view.followMotion})}>跟拍</button>
          {[30,1000].map(n => <button key={n} onClick={() => {
            play(false); patch({renderMode:'multiframe'});
            dispatch({type:'parameters',patch:{shutterSeconds:1/n,constantExposure:true}});
          }}>1/{n} s</button>)}
        </>}
        <span>{motion ? '暂停后用多帧合成快门拖影。' : '拍同一时刻，比较不同快门速度。'}</span>
      </>}
    </div>}
  </>;
}
