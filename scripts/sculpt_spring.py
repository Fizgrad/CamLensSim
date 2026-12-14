"""Blender 4.3: blender -b -t 4 -P scripts/sculpt_spring.py
Independent portrait sculpt in millimetres, exported to metre-scale glTF.
"""
import bpy, math, random
from math import pi, sin, cos, exp, sqrt, atan2
from mathutils import Vector
from pathlib import Path

root = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(28)
rand = random.uniform
def gaussian(x): return exp(-x*x)
def clamp(x): return max(0, min(1,x))
def mix(a,b,t): return tuple(u*(1-t)+v*t for u,v in zip(a,b))
def rgb(code):
    return tuple((i/255)**2.2 for i in bytes.fromhex(code))
def point(p): return Vector((p[0],-p[2],p[1]))*.001
def empty(name, pos):
    ob=bpy.data.objects.new(name,None)
    bpy.context.collection.objects.link(ob)
    ob.location=point(pos)
    ob.empty_display_size=.01
    return ob

head=empty('SpringHead',(0,1540,0))
body=empty('SpringBody',(0,0,0))
parent=head
def material(name,code,rough=.55,paint=False):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(*rgb(code),1)
    bs.inputs['Roughness'].default_value=rough
    m.diffuse_color=(*rgb(code),1)
    if paint:
        col=m.node_tree.nodes.new('ShaderNodeVertexColor')
        col.layer_name='Tint'
        m.node_tree.links.new(col.outputs['Color'],bs.inputs['Base Color'])
    return m
skin=material('Warm ivory','eab096')
tint=material('Complexion','ffffff',.61,True)
lip=material('Rose balm','cf7975',.36)
crease=material('Lid fold','b06c5e')
mouth=material('Mouth','692936')
dark=material('Lash','291a1c')
white=material('Sclera','d1b8a8',.38)
sclera=material('Porcelain','ffffff',.38,True)
iris=material('Chestnut','ffffff',.21,True)
black=material('Pupil','140f12',.16)
light=material('Catchlight','ffffff',.12)
hair=[material('Silk'+str(i),c,.36) for i,c in enumerate(['181619','211d20','261f20','332828','151418','413134'])]
def obj(name,vs,fs,mat,colors=None):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata([point(v) for v in vs],[],fs)
    mesh.update()
    if mat.name in ['Sky knit', 'Cotton', 'Rib', 'Indigo']:
        uv=mesh.uv_layers.new(name='Weave')
        for loop in mesh.loops:
            x,y,z=vs[loop.vertex_index]
            uv.data[loop.index].uv=((x+.45*z)/95,y/95)
    mesh.materials.append(mat)
    mesh.polygons.foreach_set('use_smooth',[True]*len(fs))
    if colors:
        attr=mesh.color_attributes.new(name='Tint',type='FLOAT_COLOR',domain='POINT')
        attr.data.foreach_set('color',[c for col in colors for c in (*col,1)])
    ob=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(ob)
    ob.parent=parent
    return ob
def patch(name,mat,fn,n=48,m=12,paint=None,wrap=False,flip=False):
    vs,fs,colors=[],[],[]
    w=n if wrap else n+1
    for j in range(m+1):
        for i in range(w):
            u,v=i/n,j/m
            p=fn(u,v)
            vs.append(p)
            if paint: colors.append(paint(p,u,v))
            if j and i<n:
                a=(j-1)*w+i
                b=(j-1)*w+(i+1)%w
                f=(a,b,b+w,a+w)
                fs.append(f[::-1] if flip else f)
    return obj(name,vs,fs,mat,colors)
def orb(name,mat,c,r,n=24):
    def fn(u,v):
        a,b=2*pi*u,pi*(v-.5)
        return c[0]+r[0]*sin(a)*cos(b),c[1]+r[1]*sin(b),c[2]+r[2]*cos(a)*cos(b)
    return patch(name,mat,fn,n,n//2,wrap=True)
def spline(ps,t):
    s=clamp(t)*(len(ps)-1)
    i=min(len(ps)-2,int(s))
    f=s-i
    a,b,c,d=[ps[max(0,min(len(ps)-1,k))] for k in range(i-1,i+3)]
    return tuple(y+.5*f*(z-x+f*(2*x-5*y+4*z-w+f*(3*(y-z)+w-x))) for x,y,z,w in zip(a,b,c,d))
# Parallel transport keeps tapered strands and bent sleeves free of twists.
batches={}
def tube(name,mat,ps,r,n=16,k=7,flat=1):
    vs,fs=batches.setdefault((parent,name,mat),([],[]))
    axis=Vector((0,0,1))
    base=len(vs)
    for j in range(n+1):
        t=j/n
        p=Vector(spline(ps,t))
        tangent=(Vector(spline(ps,t+.0001))-Vector(spline(ps,t-.0001))).normalized()
        if abs(axis.dot(tangent))>.9999: axis=Vector((1,0,0))
        side=tangent.cross(axis).normalized()
        axis=side.cross(tangent)
        width=r(t) if callable(r) else r
        start=len(vs)
        for i in range(k):
            a=i*2*pi/k
            vs.append(p+width*(axis*cos(a)*flat+side*sin(a)))
            if j:
                x=start+i
                y=start+(i+1)%k
                fs.append((x-k,y-k,y,x))
    if name in ['Fingers','Palm','Wrist','Thumb']:
        fs.append(tuple(range(base,base+k))[::-1])
        fs.append(tuple(range(start,start+k)))
def flush():
    for (owner,name,mat),(vs,fs) in batches.items():
        ob=obj(name,vs,fs,mat)
        ob.parent=owner
    batches.clear()

# Jaw, cheeks, temples and cranium. Cross-sections progress from chin to crown.
rings=[(-72,1,51,50),(-69,15,63,26),(-62,28,69,0),(-49,43,70,-28),
       (-34,55,71,-47),(-13,63,71,-68),(10,68,71,-82),(32,69,68,-91),
       (55,70,70,-94),(78,69,67,-90),(99,61,55,-81),(116,44,34,-66),
       (126,25,13,-46),(130,.2,-17,-18)]
def relief(x,y):
    a=abs(x)
    def g(h,v,w,d): return gaussian((a-h)/w)*gaussian((y-v)/d)
    return (6*g(36,3,23,17) - 6*g(31,28,20,11) + 3*g(30,44,22,9)
            + 10*g(0,14,8,27)+16*g(0,0,9,9)+7*g(10,-4,5.4,5.5)
            - 3*g(7,-7,3,2) + 3*g(0,-6,4,6) + 5*g(0,-27,26,14)
            - 2*g(0,-15,3,6)-3*g(24,-23,5,6)+2*g(0,-56,18,8))
def face(u,v):
    y,w,f,b=spline(rings,v)
    a=2*pi*u
    x=w*sin(a)
    c=cos(a)
    z=(f+b)/2+(f-b)/2*c
    if c>0: z+=c*(relief(x,y)+.22*(f-b)*(1-c))
    return x,y,z
def depth(x,y):
    lo,hi=0,1
    for _ in range(15):
        t=(lo+hi)/2
        if spline(rings,t)[0]<y: lo=t
        else: hi=t
    return face(math.asin(max(-1,min(1,x/spline(rings,t)[1])))/(2*pi),t)[2]
def shade(p,u,v):
    x,y,z=p
    a=abs(x)
    col=rgb('efbda2')
    for tone,h,w,b,d,power in [('e77b77',41,22,5,14,.42),('cc7d69',30,22,30,12,.6),
            ('f79585',0,14,0,10,.46),('802e2a',7,3,-7,1.6,.94),('c76c61',25,6,-23,5,.42),
            ('ed9688',0,27,-29,10,.45),('b97962',0,65,-71,13,.7)]:
        col=mix(col,rgb(tone),power*gaussian((a-h)/w)*gaussian((y-b)/d)*clamp(z/45))
    return tuple(c*rand(.982,1.018) for c in col)
patch('Face',tint,face,256,192,shade,True)
for s in [-1,1]:
    orb('Ear',skin,(s*68,11,-2),(10,25,13))
    orb('Earlobe',skin,(s*69,-8,4),(7,9,8))
    orb('Nostril',mouth,(s*7,-7,depth(7,-7)),(2.8,.95,.55))
    # Sculpt a curved almond opening, with a continuous tear line and raised lid.
    def eye(t,v):
        x=16.5+28*t
        h=sin(pi*t)**.78
        y=24+2.15*t+h*(-3.7+9.8*v)
        z=depth(x,y)+.32+4.8*h*(1-.18*(2*v-1)**2)
        return s*x,y,z
    patch('EyeWhite',sclera,eye,56,18,lambda p,u,v:mix(rgb('ba8580'),rgb('f6ece5'),
        sin(pi*u)**.45*(1-.77*v**3)),flip=s<0)
    def disc(u,v):
        a=2*pi*u
        x=30.65+cos(a)*6.27*v
        t=(x-16.5)/28
        h=sin(pi*t)**.78
        y=min(24+2.15*t+6.1*h,max(24+2.15*t-3.7*h,26.15+sin(a)*6.27*v))
        _,_,z=eye(t,(y-24-2.5*t+3.7*h)/(9.8*h))
        return s*x,y,z+.15+.44*(1-v*v)
    def iris_color(p,u,v):
        if v<.46: return rgb('100d10')
        c=mix(rgb('291818'),rgb('875537'),clamp(.36-.5*sin(u*2*pi)+rand(-.18,.18)))
        return mix(c,rgb('1e1718'),clamp((v-.78)*5))
    patch('Iris',iris,disc,96,24,iris_color,True,s>0)
    x,y,z=disc(.36 if s==1 else .14,.53)
    orb('Glint',light,(x,y,z+.15),(.93,.8,.34),12)
    for upper in [0,1]:
        def lid(t,v):
            x,y,z=eye(t,upper)
            y+=(1 if upper else -1)*sin(pi*t)**.6*v*(8 if upper else 6)
            return x,y,(1-v)*z+v*(depth(x,y)+.12)+.45*sin(pi*v)
        patch('Eyelid',skin,lid,50,9,flip=(s<0)==bool(upper))
        tube('Lashline',dark if upper else crease,[eye(i/24,upper) for i in range(25)],
             lambda t:.08+(1.04 if upper else .19)*sin(pi*t)**.55,42)
        if upper: tube('Crease',crease,[lid(i/20,.51) for i in range(2,20)],.23,30)
    for i in range(36):
        t=rand(.14,.98)
        x,y,z=eye(t,1)
        l=rand(2.6,5.3)*t**.4
        tube('Lashes',dark,[(x,y,z),(x+s*t,y+.7,z+l*.55),(x+s*3*t,y+l*.76,z+l)],lambda f:.16*(1-f),6,4)
    for i in range(155):
        t=rand(0,.97)
        ps=[]
        for j in range(3):
            h=t+j*.068
            x=s*(13+35*h)
            y=43+4*sin(pi*h)-h*2+rand(-.36,.36)+(i/155-.5)*4*(1-h**3)+j*(1-t)*.8
            ps.append((x,y,depth(x,y)+.45))
        tube('Brows',hair[i%4],ps,lambda f:.28*(1-f*.83),4,4)
# Smile with a Cupid's bow and a narrow arc of visible teeth.
def smile(u,v,which):
    x=46*(u-.5)
    a=abs(2*u-1)
    h=(1-a*a)**.75
    y=-29+4.4*a*a+.84*x/24
    if which==1: y+=h*(2+v*(3.3+1.55*gaussian((a-.24)/.18)))
    elif which==-1: y-=h*(2+v*5)
    else: y+=h*(4*v-2)
    return x,y,depth(x,y)+.35+h*((3*(1-v)+2*sin(pi*v)) if which else 1.3)
for k in [-1,0,1]:
    patch('Smile',lip if k else mouth,lambda u,v:smile(u,v,k),76,10,flip=k<0)
def teeth(u,v):
    x,y,z=smile(.08+u*.84,.27+v*.73,0)
    return x,y,z+.26
patch('Teeth',white,teeth,64,8)

# A dark underlayer and tapered locks from a slightly off-centre part.
def cap(u,v):
    a=2*pi*u
    b=(1-v)*(1.19+1.25*clamp((.92-cos(a))*1.55))
    return 80*sin(b)*sin(a),39+100*cos(b),-14+100*sin(b)*cos(a)
patch('Crown',hair[0],cap,96,32,wrap=True)
def curtain(u,v):
    a=1.16+u*(2*pi-2.32)
    return (81+12*v)*sin(a)+19*v*v,61-469*v+28*sin(5*a)*v**5,-15+94*cos(a)-99*v
patch('Underlayer',hair[0],curtain,90,32,flip=True)
for side in [-1,1]:
    for i in range(185):
        t=i/184
        a=side*(1.04+2.14*t)
        x=sin(a)*rand(78,89)
        z=-14+cos(a)*rand(98,106)
        end=rand(-462,-352)
        front=t<.116
        drift=rand(0,36)
        ps=[(-8,137+rand(-2,3),15-t*56),
            (x*.53-3,126,z*.61),(x*.89,91,z*.91),(x,41,z),
            (x*1.012,-27,z+14 if front else z-12),
            (x*1.14,-115,105 if front else min(-93,z-83)),
            (x*1.37+drift*.18,-246,121 if front else min(-117,z-103)),
            (x*1.5+drift,end,127+rand(-13,8) if front else z-151)]
        width=rand(2.4,5.4) if i%3 else rand(.24,.68)
        tube('Long locks',random.choice(hair[:5]),ps,lambda t:width*(1-t**6)+.035,29,5,.59)
    for i in range(170):
        t=i/169
        x=(side*58+6)*t-6
        end=45+3*sin(16*t)+rand(-2.8,3.3)-41*t**6
        ps=[(-7,138,13),(x*.46,130,42),(x*.82,102,72-9*t*t),
            (x,73,85-15*t*t),(x+side*(5+6*t),end,78-18*t*t)]
        w=rand(.45,1.82)*(1.2 if t>.66 else .74)
        tube('Fringe',random.choice(hair[:4]),ps,lambda f:w*(1-f**9)+.018,18,5,.65)
    for i in range(23):
        x=side*rand(58,78)
        tube('Wisps',random.choice(hair),[(x*.51,119,42),(x,66,58),(x*.96,12,53),
            (x+side*6,-52,56),(x+side*rand(-2,21),rand(-174,-87),77)],lambda t:.22*(1-t**3),21,4)
gold=material('Brass','d59d4d',.29)
gold.node_tree.nodes.get('Principled BSDF').inputs['Metallic'].default_value=.72
for y in [58,65]:
    tube('Barrettes',gold,[(53,y,67),(64,y+4,58),(74,y+9,46)],1.15,12,8)
flush()
parent=body
cream=material('Cotton','fff4e2',.8)
blue=material('Sky knit','82aeca',.83)
trim=material('Rib','5e8ba8',.76)
denim=material('Indigo','273849',.86)
sole=material('Gum','b58660')
def lathe(name,m,rows,folds=0):
    def fn(u,v):
        y,w,d,x,z=spline(rows,v)
        a=2*pi*u
        f=folds*(sin(13*a+v*3)+.4*sin(23*a-v*5))
        return x+(w+f)*sin(a),y,z+(d+f)*cos(a)
    return patch(name,m,fn,88,32,wrap=True)
lathe('Neck',skin,[(1390,80,53,0,0),(1442,45,43,0,0),(1498,37,36,0,0),(1554,44,43,0,-3)])
lathe('Pullover',blue,[(955,131,93,0,0),(1002,151,99,0,1),(1102,131,91,0,2),
    (1200,142,105,0,12),(1280,155,116,0,14),(1350,170,98,0,0),(1390,166,73,0,0),
    (1424,94,68,0,0),(1437,51,48,0,0)],1.65)
lathe('Hem',trim,[(943,171,121,0,0),(969,170,120,0,0),(987,164,116,0,0),(1001,150,102,0,0)],1.1)
lathe('Ribbed mock neck',cream,[(1426,94,76,0,0),(1432,73,65,0,0),(1442,51,49,0,0),
    (1460,47,47,0,0),(1464,45,45,0,0),(1463,40,40,0,0),(1455,38,37,0,0)],.55)
tube('Neck seam',cream,[(96*sin(i*pi/40),1427,77*cos(i*pi/40)) for i in range(81)],3,128,8)
for i in range(84):
    a=2*pi*i/84
    tube('Collar rib',cream,[(w*sin(a),y,d*cos(a)) for y,w,d in
         [(1427,93,75),(1432,73,65),(1442,51,49),(1461,47,47)]],1,8,5)
for s in [-1,1]:
    # Relaxed wide-leg jeans with a slight weight shift.
    lathe('Denim',denim,[(71,74,74,s*119,21*s),(107,82,81,s*118,23*s),
        (184,74,79,s*116,24*s),(437,76,83,s*96,22*s),(521,78,78,s*93,15*s),
        (749,82,91,s*83,2),(881,87,101,s*76,0),(973,74,89,s*70,0)],2)
    x=s*119
    z=21*s
    orb('Sneaker',cream,(x,55,z+39),(55,47,124))
    orb('Outsole',sole,(x,18,z+39),(57,18,129))
    for j in range(5):
        tube('Laces',cream,[(x-23,91-j*3,z+44+j*12),(x,104-j*4,z+48+j*12),(x+23,91-j*3,z+44+j*12)],3,7)
# Articulated wave, with a soft bend through the wrist.
for raised in (True,False):
    if raised:
        arm=[(-128,1353,0),(-183,1323,12),(-243,1210,52),(-272,1148,91),
             (-279,1186,134),(-248,1297,148),(-211,1391,146)]
        direction=Vector((.27,.963,0)).normalized()
    else:
        arm=[(123,1349,0),(174,1318,0),(204,1195,-29),(219,1095,-35),
             (218,1022,-24),(209,935,4),(202,853,36)]
        direction=Vector((-.16,-.98,.13)).normalized()
    tube('Sleeve',blue,arm,lambda t:(55+7*sin(t*pi)-16*t+2.1*sin(t*41)+1.4*sin(t*65))*min(1,.45+10*t),64,32)
    wrist=Vector(arm[-1])
    tube('Cuffs',trim,[wrist-direction*28,wrist,wrist+direction*27],lambda t:43-10*t+sin(t*28),18,32)
    tube('Wrist',skin,[wrist,wrist+direction*28,wrist+direction*55],21,10,18,.77)
    across=Vector((direction.y,-direction.x,0)).normalized()
    palm=wrist+direction*68
    tube('Palm',skin,[wrist+direction*29,palm,palm+direction*36],lambda t:21+14*sin(2.61*t),18,22,.47)
    for i,l in enumerate([58,76,83,75]):
        h=i-1.5
        start=palm+across*(h*15.4)+direction*(26-3*h*h)
        end=start+direction*l+across*h*(8 if raised else 2)+Vector((0,0,7))
        mid=Vector(mix(start,end,.54))+across*h*1.25+Vector((0,0,-6))
        tube('Fingers',skin,[start,mid,end],lambda t:(8.4-2.6*t+.55*sin(t*13))*min(1,sqrt(11*(1-t))),20,12,.92)
        orb('Knuckle',skin,start+direction*6,(9,12,8),12)
    orb('Thenar',skin,palm+across*15+Vector((0,0,6)),(18,24,13),16)
    tube('Thumb',skin,[palm+across*12-direction*13,palm+across*37+direction*6+Vector((0,0,5)),palm+across*55+direction*34+Vector((0,0,12))],
         lambda t:(15-7*t)*min(1,sqrt(12*(1-t))),17,12)
flush()
# Fuse the palm, finger bases and wrist into a single continuous surface.
bpy.ops.object.select_all(action='DESELECT')
for ob in list(bpy.context.scene.objects):
    if ob.name.split('.')[0] in ['Palm','Fingers','Thumb','Wrist','Thenar','Knuckle']:
        ob.select_set(True)
        bpy.context.view_layer.objects.active=ob
bpy.ops.object.join()
hands=bpy.context.object
hands.name='Hands'
hands.data.remesh_voxel_size=.00165
bpy.ops.object.voxel_remesh()
smooth=hands.modifiers.new('Tendon transitions','SMOOTH')
smooth.factor=.79
smooth.iterations=6
bpy.ops.object.modifier_apply(modifier=smooth.name)
bpy.ops.object.shade_smooth()
# Fine chain and a small enamel daisy pendant.
for s in [-1,1]:
    tube('Chain',gold,[(s*51,1442,5),(s*70,1426,59),(s*69,1402,73),
        (s*42,1377,92),(0,1351,106)],.94,28,6)
for i in range(8):
    a=i*pi/4
    orb('Petal',cream,(6*sin(a),1341+6*cos(a),111),(3,3.6,2.2),12)
orb('Centre',gold,(0,1341,113),(4,4,2.5),16)
flush()
# Keep the editable source separate from the website asset.
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(root/'art/Spring.blend'),compress=True)
bpy.ops.export_scene.gltf(filepath=str(root/'src/scenes/assets/spring.glb'),export_format='GLB',
    export_yup=True,export_cameras=False,export_lights=False,export_animations=False)
