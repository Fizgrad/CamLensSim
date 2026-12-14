// Supply the trial only to this browser. No application module or asset is replaced.
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
const dir = resolve(process.argv[2]);
const browser = await chromium.launch({channel:'chrome',args:['--use-angle=metal']});
try {
  for (const label of ['A','B']) {
    const page = await browser.newPage({viewport:{width:1440,height:1100}});
    page.on('pageerror',console.error);
    await page.route('**/rig-trial.bin',r=>r.fulfill({path:resolve(dir,label+'.bin')}));
    await page.goto('http://127.0.0.1:5173/',{waitUntil:'networkidle'});
    await page.getByLabel('选择场景').selectOption('portrait');
    const lens = page.getByLabel('镜头预设');
    await lens.selectOption('prime-85');
    await page.getByLabel('选择人物').selectOption('cartethyia');
    const ready = () => page.waitForFunction(() => {
      const e = window.__engine, a = e?.world.scene.getObjectByName('outdoor-portrait-model');
      return a?.userData.character==='cartethyia' && !a.userData.aoPending && !e.frame;
    });
    await ready();
    await page.evaluate(async () => {
      const e=window.__engine, actor=e.world.scene.getObjectByName('outdoor-portrait-model');
      const mesh=actor.children[0], geo=mesh.geometry;
      // The body atlas uses alpha as a mask even for fully opaque limbs.
      for (const m of mesh.material) {
        if (m.userData.surface==='skin' && m.map?.image.src.includes('/7.png')) {
          m.alphaTest=0;
          m.needsUpdate=true;
        }
      }
      const {setActorPose}=await import('/src/scenes/portraitActors.ts');
      const {stances}=await import('/src/scenes/portraitOptions.ts');
      const data=await (await fetch('/rig-trial.bin')).arrayBuffer();
      const off=new DataView(data).getUint32(0,true);
      const {vertices:n,bones,groups}=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,off-4)));
      const raw=new Float32Array(data,off,n*8);
      for(let i=0;i<n;i++) if(raw[8*i]!==geo.attributes.position.getX(i) ||
        raw[8*i+1]!==geo.attributes.position.getY(i) || raw[8*i+2]!==geo.attributes.position.getZ(i))
        throw Error('Source order changed');
      const Attribute=geo.attributes.position.constructor, Bone=mesh.skeleton.bones[0].constructor;
      const Skeleton=mesh.skeleton.constructor;
      const idx=new Uint16Array(data,off+n*32,n*4), weights=new Float32Array(data,off+n*40,n*4);
      geo.setAttribute('skinIndex',new Attribute(idx,4));
      geo.setAttribute('skinWeight',new Attribute(weights,4));
      actor.position.setScalar(0);actor.scale.setScalar(1);actor.rotation.set(0,0,0);
      mesh.skeleton.bones[0].removeFromParent();
      mesh.skeleton.dispose();
      const joints=bones.map(b=>Object.assign(new Bone(),{name:b.name}));
      bones.forEach(({parent,position},i)=>{
        const j=joints[i];j.position.fromArray(position);
        if(parent>=0) j.position.sub(j.position.clone().fromArray(bones[parent].position));
        (joints[parent]??mesh).add(j);
      });
      actor.updateMatrixWorld(true);
      mesh.bind(new Skeleton(joints));
      const v=mesh.position.clone();
      let error=0;
      for(let i=0;i<n;i++){
        const p=v.fromBufferAttribute(geo.attributes.position,i).clone();
        error=Math.max(error,mesh.getVertexPosition(i,v).distanceTo(p));
      }
      if(error>1e-6) throw Error('Rest pose drift '+error);
      const body=groups[9], original=new Uint32Array(data,off+n*56);
      const bodyIds=new Set(original.subarray(body.start,body.start+body.count));
      window.trial=(id)=>{
        const stance=stances.find(s=>s.id===id);
        joints.forEach(j=>j.quaternion.identity());
        const joint=name=>mesh.skeleton.getBoneByName(name);
        const [twist,hip,knee,shoulder,arm]={
          relaxed:[-.045,.028,.045,.023,.79],
          lookBack:[-.16,.08,.1,.07,.84],
          tilt:[.088,-.065,.13,.065,.745],
          open:[-.065,.036,.08,-.12,-.355],
          stress:[0,0,0,0,Math.PI*40/180],
        }[id];
        const s=stance??stances[0];
        joint('Hips').rotation.y=hip;
        joint('Spine').rotation.y=twist*.38;
        joint('Chest').rotation.y=twist*.62;
        joint('Neck').rotation.y=s.turn*.3;
        for(const side of [1,-1]){
          const limb=name=>joint(name+(side>0?'_L':'_R'));
          limb('Shoulder').rotation.z=-side*shoulder;
          limb('UpperArm').rotation.z=-side*arm;
          // Flex perpendicular to the authored A-pose forearm.
          const flex=id==='tilt'&&side===1?.78:id==='open'?.08:.245;
          const axis=v.set(-.104,-side*.157,0).normalize();
          limb('LowerArm').quaternion.setFromAxisAngle(axis,flex);
          limb('Hand').rotation.z=side*(id==='open'?.09:-.052);
          limb('UpperLeg').rotation.set(-knee/2,-hip,0,'YXZ');
          limb('LowerLeg').rotation.x=knee;
          limb('Foot').rotation.x=-knee/2;
        }
        const t=performance.now();
        setActorPose(actor,{...s,turn:s.turn*.7-twist-hip});
        const cpu=performance.now()-t;
        e.invalidate();
        const hands=[[],[]],sections=[[],[]];
        for(let i=0;i<n;i++){
          const name=bones[idx[i*4]].name;
          const x=raw[8*i],y=raw[8*i+1],z=raw[8*i+2];
          const side=x>0?1:0;
          mesh.getVertexPosition(i,v);
          if(name.startsWith('Hand') && Math.abs(x)>.48 && z>-.13) hands[side].push(Math.abs(v.x));
          if (bodyIds.has(i) && Math.abs(z+.084)<.048) {
            const dx=Math.abs(x)-.144, dy=y+.194;
            const along=.81*dx-.586*dy, across=.586*dx+.81*dy;
            if(along>.034 && along<.066 && Math.abs(across)<.048){
              const a=.626+arm+shoulder;
              sections[side].push([across, Math.sin(a)*Math.abs(v.x)+Math.cos(a)*v.y]);
            }
          }
        }
        return {error,cpu,hands:hands.map(a=>Math.max(...a)),depth:sections.map(a=>[0,1].map(k=>{
          const values=a.map(row=>row[k]);return Math.max(...values)-Math.min(...values);
        })),eye:actor.userData.eyes[0].toArray()};
      };
    });
    const frame=page.getByTestId('image-frame');
    const shot=async name=>{
      await ready();
      await frame.screenshot({path:resolve(dir,label+'-'+name+'.png')});
    };
    const results={};
    async function pose(id) {
      results[id]=await page.evaluate(id=>window.trial(id),id);
      await ready();
    }
    await pose('relaxed');
    await shot('85');
    await lens.selectOption('prime-24');
    await page.getByRole('group',{name:'人像构图'}).getByRole('button',{name:'全身',exact:true}).click();
    await page.waitForTimeout(500);
    await shot('24');
    for (const id of ['stress','lookBack','tilt','open']) {
      await pose(id);
      await shot(id);
    }
    console.log(label,results.relaxed);
    writeFileSync(resolve(dir,label+'.json'),JSON.stringify(results,null,2));
    await page.close();
  }
} finally { await browser.close(); }
