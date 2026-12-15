import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useSimulator } from '../state/simulator';
import './cameraMenu.css';

const defaults = { brightness:0, contrast:0, info:true, center:true, zebra:0, meters:false, raw:false, shutterSound:true };
type Display = typeof defaults;
const key = 'camlens-display-v1';

export function useDisplay() {
  const [display,setDisplay] = useState<Display>(() => {
    try { return {...defaults,...JSON.parse(localStorage.getItem(key) ?? '{}')}; }
    catch { return defaults; }
  });
  useEffect(() => {
    try { localStorage.setItem(key,JSON.stringify(display)); } catch { /* Private browsing. */ }
  },[display]);
  return {display,change:(patch:Partial<Display>) => setDisplay(d => ({...d,...patch}))};
}

export function CameraMenu({display,change}:ReturnType<typeof useDisplay>) {
  const {state,dispatch} = useSimulator();
  const dialog = useRef<HTMLDialogElement>(null);
  const [page,setPage] = useState(0);
  const [full,setFull] = useState(false);
  const [notice,setNotice] = useState('');
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement);
    sync();
    document.addEventListener('fullscreenchange',sync);
    return () => document.removeEventListener('fullscreenchange',sync);
  },[]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setNotice('');
    } catch {
      setNotice('浏览器未允许系统全屏，可使用取景栏的沉浸取景。');
      if (!dialog.current?.open) dialog.current?.showModal();
    }
  }
  const toggle = (label:string, active:boolean, onClick:()=>void) =>
    <button className="cam-row" aria-pressed={active} onClick={onClick}>
      {label}<strong>{active ? '开启' : '关闭'}</strong>
    </button>;
  return <>
    <button className="tool-button cam-menu-key" aria-label="相机设置" title="相机设置"
      onClick={() => dialog.current?.showModal()}>MENU</button>
    <button className="tool-button cam-full" title={full?'退出系统全屏':'系统全屏'} aria-label={full?'退出系统全屏':'系统全屏'}
      aria-pressed={full} onClick={fullscreen}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="1" y="2" width="22" height="18" rx="2" strokeWidth="1.5"/>
        <path transform="translate(4 3) scale(.67)" d={full?'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5':'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6'}/>
      </svg>
    </button>
    <dialog ref={dialog} className="cam-menu" aria-label="相机设置" onClose={() => setNotice('')}
      onClick={e => {if(e.target === e.currentTarget) dialog.current?.close();}}>
      <section>
        <header><Icon name="sliders" size={18}/> 相机设置 <small>SET UP　{page+1} / 3</small>
          <button aria-label="关闭设置" onClick={() => dialog.current?.close()}><Icon name="close"/></button>
        </header>
        <nav>{['显示屏','取景辅助','图像记录'].map((name,i) =>
          <button key={name} aria-pressed={i===page} onClick={() => setPage(i)}>{name}</button>)}</nav>
        <div className="cam-items">
          {page===0 ? <>
            {(['brightness','contrast'] as const).map((k,i) =>
              <label key={k} className="cam-row">{i?'显示对比度':'显示亮度'}
                <input type="range" min="-5" max="5" step="1" value={display[k]}
                  onChange={e => change({[k]:e.target.valueAsNumber})}/>
                <output>{display[k]>0?'+':''}{display[k]}</output>
              </label>)}
            {toggle('拍摄信息',display.info,()=>change({info:!display.info}))}
            {toggle('系统全屏',full,fullscreen)}
            <p>显示调整仅影响取景屏。照片曝光和测光读数保持不变。</p>
          </> : page===1 ? <>
            {toggle('中心标记',display.center,()=>change({center:!display.center}))}
            {toggle('三分网格',state.view.grid,()=>dispatch({type:'view',patch:{grid:!state.view.grid}}))}
            {toggle('直方图与水平仪',display.meters,()=>change({meters:!display.meters}))}
            <label className="cam-row">高光斑马纹
              <select value={display.zebra} onChange={e => change({zebra:Number(e.target.value)})}>
                <option value={0}>关闭</option>
                {[90,95,100].map(level => <option key={level} value={level}>{level}%</option>)}
              </select>
            </label>
            {toggle('合焦提示音',state.view.focusSound,()=>dispatch({type:'view',patch:{focusSound:!state.view.focusSound}}))}
            {toggle('快门音效',display.shutterSound,()=>change({shutterSound:!display.shutterSound}))}
            <p>斑马纹根据预览亮度提示高光，不代表 RAW 已过曝。辅助标记不会写入照片。</p>
          </> : <>
            {[false,true].map(raw => <button key={String(raw)} className="cam-row" aria-label={raw?"RAW + PNG":"PNG"} aria-pressed={raw===display.raw}
              onClick={() => change({raw})}>{raw?'RAW + PNG':'PNG'}<strong>{raw?'16 位 DNG':'8 位'} {raw===display.raw?'✓':''}</strong></button>)}
            <p>模拟 RAW 保存色调映射前的线性 RGB，包含镜头效果与模拟噪声。每百万像素额外约 6 MB，多帧合成会更慢。</p>
            <p>拍照后从相册分别导出 PNG 和 DNG。已有 PNG 无法还原 RAW。</p>
          </>}
          {notice && <p role="status">{notice}</p>}
        </div>
        <footer><button onClick={() => change({brightness:0,contrast:0,info:true,center:true,zebra:0,meters:false})}>重置显示</button>
          <button onClick={() => dialog.current?.close()}>完成</button></footer>
      </section>
    </dialog>
  </>;
}
