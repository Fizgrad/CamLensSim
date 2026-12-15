import { playShutterSound } from '../audio/shutterSound';
import type { PrintOptions } from '../photography/tiles';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { deletePhoto, loadPhotos, savePhoto, type Photo, type Setup } from '../photography/album';
import type { Process } from '../photography/develop';
import type { SimulatorRenderer } from '../renderer/SimulatorRenderer';
import { getLens, getSensor } from '../data/equipment';
import { getScene } from '../scenes/registry';
import { characters, stances } from '../scenes/portraitOptions';
import { Icon } from './Icon';
import { encodeDng } from '../photography/dng';
import './photo.css';

function describe(photo: Photo) {
  const { parameters: p, view, sceneId } = photo.state;
  return {
    场景: getScene(sceneId).name,
    人物: sceneId === 'portrait' ? characters.find(c => c.id === photo.character)?.name : undefined,
    姿势: sceneId === 'portrait' ? stances.find(s => s.id === photo.stance)?.name : undefined,
    画幅: getSensor(p.sensorId).shortName,
    镜头: getLens(p.lensId).shortName,
    焦距: p.focalLengthMm + ' mm',
    光圈: 'f/' + Number(p.aperture.toFixed(2)),
    快门: (p.shutterSeconds < 1 ? '1/' + Math.round(1 / p.shutterSeconds) : p.shutterSeconds) + ' s',
    ISO: p.iso,
    焦点: p.focusDistanceM === Infinity ? '∞' : p.focusDistanceM.toFixed(3) + ' m',
    机位: [p.pose.x,p.pose.y,p.pose.z].map(v => v.toFixed(2)).join(' / ') + ' m',
    方向: [p.pose.yawDeg,p.pose.pitchDeg].map(v => v.toFixed(1) + '°').join(' / '),
    倾角: p.tiltDeg + '°', 平移: [p.shiftX,p.shiftY].join(' / '),
    灯光: ({original:'原场景',front:'顺光',side:'侧光',back:'逆光'})[view.light ?? 'original'],
    补光: Math.round((view.fill ?? 0) * 100) + '%',
    景深: view.depthOfField ? '开' : '关', 恒定曝光: p.constantExposure ? '开' : '关',
    摆锤: view.motionTime?.toFixed(3), 跟拍: view.followMotion ? "开" : undefined,
    记录: photo.dng ? "RAW + PNG" : "PNG", 成像: photo.method, 尺寸: photo.width + ' × ' + photo.height,
  };
}

function usePhotoUrl(photo?: Photo, raw = false) {
  const [url,setUrl] = useState('');
  useEffect(() => {
    const blob = raw ? photo?.dng : photo?.image;
    if (!blob) { setUrl(''); return; }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo,raw]);
  return url;
}

function Thumb({ photo }: { photo: Photo }) {
  const url = usePhotoUrl(photo);
  return url ? <img src={url} loading="lazy" alt="" /> : null;
}

function Album({ photos, close, restore, remove, develop, busy }: {
  photos: Photo[]; close: () => void; restore: (s: Setup) => void; remove: (photo: Photo) => void;
  develop: (p: Photo, mode: Process, options:PrintOptions) => void; busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [size,setSize] = useState(0);
  const [frames,setFrames] = useState(0);
  const [rays,setRays] = useState('16');
  const [record,setRecord] = useState('same');
  const [selected, select] = useState<string | undefined>(photos[0]?.id);
  const [other, compare] = useState<string>();
  const [confirm, ask] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState([50,50]);
  const first = photos.find(p => p.id === selected) ?? photos[0];
  const second = photos.find(p => p.id === other && p !== first);
  const raw = usePhotoUrl(first,true);
  const a = usePhotoUrl(first), b = usePhotoUrl(second);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const facts = first && describe(first), compareFacts = second && describe(second);
  const sensor = first && getSensor(first.state.parameters.sensorId);
  const saveRaw = record === 'same' ? !!first?.dng : record === 'raw';
  const options = (mode:Process): PrintOptions => ({
    width:size || (mode==='trace' ? 768 : 1440),
    samples:mode==='trace' ? Number(rays) : frames || (first.state.view.motionTime === undefined ? 8 : 16),
    raw:saveRaw,
  });
  const valid = Number.isInteger(+rays) && +rays>=1 && +rays<=16384;
  const canTrace = first && !['fisheye','mirror'].includes(getLens(first.state.parameters.lensId).kind)
    && !first.state.parameters.tiltDeg && first.state.view.motionTime === undefined;
  return <dialog className="film-dialog" ref={dialog} aria-label="本地相册" onCancel={close}>
    <header><strong>本地相册 <small>{photos.length} 张</small></strong>
      <span>仅保存在此浏览器</span>
      <button onClick={close} aria-label="关闭相册"><Icon name="close" /></button></header>
    {!first ? <p className="film-empty">还没有照片。按下取景器下方的快门，记录画面和拍摄参数。</p> : <>
      <div className="film-strip">{photos.map((p,i) =>
        <button key={p.id} aria-label={'选择照片 ' + (i+1)} aria-pressed={p === first || p === second}
          onClick={() => { ask(false); if (second) compare(p === first ? undefined : p.id); else select(p.id); }}>
          <Thumb photo={p} />{(p === first || p === second) && <b>{p === first ? 'A' : 'B'}</b>}
        </button>)}</div>
      <div className="film-actions">
        <button disabled={photos.length < 2} aria-pressed={!!second}
          onClick={() => { ask(false); compare(second ? undefined : photos.find(p => p !== first)?.id); }}>
          {second ? '退出对比' : '对比两张'}</button>
        {[1,2,4].map(n => <button key={n} aria-pressed={zoom === n}
          onClick={() => setZoom(n)}>{n === 1 ? '适应' : n + '×'}</button>)}
        <span>{second ? '点选缩略图替换 B · ' : ''}点画面放大细节</span>
      </div>
      <div className="film-pair" data-dual={!!second}>
        {(second ? [a,b] : [a]).map((url,i) => <button key={i} aria-label={'查看照片 ' + (i ? 'B' : 'A')}
          onClick={e => {
            const box = e.currentTarget.getBoundingClientRect();
            setCenter([100*(e.clientX-box.left)/box.width,100*(e.clientY-box.top)/box.height]);
            setZoom(zoom === 1 ? 2 : 1);
          }} onPointerMove={e => {
            if (zoom === 1 || e.pointerType !== 'mouse') return;
            const box = e.currentTarget.getBoundingClientRect();
            setCenter([100*(e.clientX-box.left)/box.width,100*(e.clientY-box.top)/box.height]);
          }}>
          {url && <img src={url} alt="" style={{transform:'scale('+zoom+')', transformOrigin:center.join('% ')+'%'}} />}
          <b>{i ? 'B' : 'A'}</b>
        </button>)}
      </div>
      <div className="film-info">
        {Object.entries(facts).map(([key,value]) => {
          const next = compareFacts?.[key as keyof typeof facts];
          if (compareFacts ? value === next : value === undefined) return null;
          return <span key={key}>{key} <strong>{value ?? '—'}{second && ' → ' + (next ?? '—')}</strong></span>;
        })}
        {compareFacts && JSON.stringify(facts) === JSON.stringify(compareFacts) && <span>两张照片的拍摄读数一致</span>}
      </div>
      <div className="print-controls">
        <label>精修尺寸<select value={size} onChange={e=>setSize(+e.target.value)}>
          <option value="0">快速预览</option>
          {[1440,2048,3840,5760,7680].map((w,i)=><option key={w} value={w}>
            {['高清','2K','4K','6K','8K'][i]} · {w} × {Math.round(w*sensor.heightMm/sensor.widthMm)}
          </option>)}
        </select></label>
        <label>多帧采样<select value={frames} onChange={e=>setFrames(+e.target.value)}>
          <option value="0">自动</option>
          {[4,8,16,32,64].map(n=><option key={n} value={n}>{n} 帧</option>)}
        </select></label>
        {canTrace && <label>光追采样<input type="number" min={1} max={16384} step={1} aria-invalid={!valid}
          value={rays} onChange={e=>setRays(e.target.value)}/></label>}
        <label>精修格式<select value={record} onChange={e=>setRecord(e.target.value)}>
          <option value="same">沿用原片</option><option value="png">PNG</option><option value="raw">RAW + PNG</option>
        </select></label>
      </div>
      <small>{size ? '保持画幅比例，分块渲染。' : '快速预览宽度为多帧 1440 px、光追 768 px。'}
        {canTrace && !valid ? '请填入 1 至 16384 的整数。' : ''}
        {(size>=3840 || (canTrace && +rays>=256)) && '高分辨率或高采样可能耗时数小时，请保持页面打开。'}
        {saveRaw && size>0 && ' DNG 约 '+Math.ceil(size*size*sensor.heightMm/sensor.widthMm*6/1e6)+' MB。'}
      </small>
      <footer className="film-actions">
        <button className="film-primary" onClick={() => { restore(first); close(); }}>恢复机位与参数</button>
        <a href={a} download={'CamLens-' + first.time + '.png'}>导出 PNG</a>
        {first.dng && raw && <a href={raw} download={'CamLens-' + first.time + '.dng'}>导出 DNG</a>}
        <button disabled={busy} onClick={() => { develop(first,'stack',options('stack')); close(); }}>多帧精修</button>
        {canTrace && <button disabled={busy || !valid} onClick={() => { develop(first,'trace',options('trace')); close(); }}>光追精修</button>}
        <button className="film-delete" onClick={() => {
          if (!confirm) return ask(true);
          remove(first); ask(false); compare(undefined); select(photos.find(p => p !== first)?.id);
        }}>{confirm ? '确认删除 A' : '删除'}</button>
        {confirm && <button onClick={() => ask(false)}>取消</button>}
      </footer>
      <small>操作应用于 A。精修按记录的机位与参数重新渲染，另存副本。</small>
    </>}
  </dialog>;
}

export function PhotoDesk({ setup, engine, ready, restore, children, shutterSound }: {
  shutterSound: boolean; setup: Setup; engine: RefObject<SimulatorRenderer | null>; ready: boolean;
  restore: (setup: Setup) => void; children: React.ReactNode;
}) {
  const shutter = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const release = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (target instanceof HTMLElement && target !== shutter.current &&
        (target.isContentEditable || target.closest('input, textarea, select, button, a[href], summary, [role="button"]'))) return;
      // Prevent a second native activation when the shutter itself has focus.
      event.preventDefault();
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      shutter.current?.click();
    };
    window.addEventListener('keydown', release);
    return () => window.removeEventListener('keydown', release);
  }, []);
  const [photos,setPhotos] = useState<Photo[]>([]);
  const [open, show] = useState(false);
  const [notice, notify] = useState('');
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const pause = useRef(false);
  const [paused,setPaused] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => {
    let live = true;
    loadPhotos().then(saved => {
      if (live) setPhotos(current => [...current, ...saved.filter(p => !current.some(c => c.id === p.id))]);
    }).catch(() => { if (live) notify('无法打开本地存储，照片仅在本页保留'); });
    return () => { live = false; job.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (job.current) engine.current?.setDeveloping(true);
  }, [engine, setup.state.sceneId, ready]);
  async function save(source: Setup, data: Pick<Photo,'image'|'width'|'height'|'method'|'dng'>) {
    const photo = { state: source.state, stance: source.stance, character: source.character, ...data,
      id: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-"), time: Date.now() };
    setPhotos(list => [photo, ...list]);
    try { await savePhoto(photo); notify('已保存 · ' + photo.method + (photo.dng ? ' · RAW + PNG' : '')); }
    catch { notify('存储空间不足或受限，请在离开前导出照片'); }
  }
  async function shoot() {
    if (!ready || !engine.current || saving) return;
    notify("");
    setSaving(true);
    try {
      const {image,width,height,method,linear} = engine.current.snapshot(setup.state.view.raw);
      if (shutterSound) playShutterSound();
      const dng = linear ? encodeDng(linear,width,height,setup.state.parameters) : undefined;
      await save(setup, { image: await image, width, height, method, dng });
    } catch (error) { notify(error instanceof Error ? error.message : '取景尚未就绪，请稍后重试'); }
    finally { setSaving(false); }
  }
  async function refine(photo: Photo, mode: Process, options:PrintOptions) {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    engine.current?.setDeveloping(true);
    setProgress('准备精修');
    try {
      const { develop } = await import('../photography/develop');
      const data = await develop(photo, mode, controller.signal, setProgress, options, () => pause.current);
      if (!controller.signal.aborted) await save(photo, data);
    } catch (error) {
      notify(controller.signal.aborted ? '已取消精修' : error instanceof Error ? error.message : '精修失败');
    } finally {
      pause.current = false; setPaused(false);
      job.current = null;
      setProgress('');
      engine.current?.setDeveloping(false);
    }
  }
  return <>
    <div className="shoot-bar">
      {children}
      <button ref={shutter} className="shutter" aria-label="拍照" aria-keyshortcuts="Enter" title="拍照（回车）" disabled={!ready || saving} onClick={shoot}><i /></button>
      <button className="roll" aria-label="打开相册" onClick={() => show(true)}>
        {photos[0] ? <Thumb photo={photos[0]} /> : <Icon name="camera" size={17}/>}
        相册 {photos.length}
      </button>
    </div>
    {(progress || notice) && <div className="film-feedback" aria-live="polite">
      {paused ? '已暂停 · ' : ''}{progress || notice}
      {progress && <button onClick={()=>{pause.current=!pause.current;setPaused(pause.current);}}>{paused?'继续精修':'暂停精修'}</button>}
      {progress && <button onClick={() => job.current?.abort()}>取消精修</button>}
    </div>}
    {open && <Album photos={photos} close={() => show(false)} restore={restore} busy={!!progress} develop={refine}
      remove={photo => { deletePhoto(photo.id).then(() => setPhotos(list => list.filter(p => p.id !== photo.id)))
        .catch(() => notify('删除失败，请检查浏览器存储权限')); }} />}
  </>;
}
