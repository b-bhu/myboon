"""Boon | Rig 01 • load with Blender 5.2 on Boon-v2.blend, --python rig.py -- final"""
import bpy, sys, os, math
from math import pi, sin, cos, sqrt, exp, radians
from mathutils import Vector, Euler
from pathlib import Path
sc=bpy.context.scene
studio = Path(__file__).resolve().parents[2]
args=sys.argv[sys.argv.index('--')+1:]
mode=args[0]
out=Path(args[1]) if len(args)>1 else studio/'out'
out.mkdir(parents=True,exist_ok=True)
cols={int(c.name[:2]):c for c in bpy.data.collections}
for i in (2,3):
    for o in list(cols[i].objects):bpy.data.objects.remove(o,do_unlink=True)
    bpy.data.collections.remove(cols[i])
bpy.data.objects.remove(bpy.data.objects['A little smile'],do_unlink=True)
def newcol(name):
    c=bpy.data.collections.new(name);sc.collection.children.link(c);return c
faces=newcol('02   /   Expression surfaces')
controls=newcol('00   /   Performance')
arm=bpy.data.armatures.new('Boon • skeleton')
rig=bpy.data.objects.new('BOON | Performance controls',arm)
controls.objects.link(rig)
rig.show_in_front=True
arm.display_type='OCTAHEDRAL'
bpy.context.view_layer.objects.active=rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
def bone(name,h,t,parent=None):
    b=arm.edit_bones.new(name)
    b.head=h;b.tail=t
    if parent:b.parent=arm.edit_bones[parent]
    return name
bone('Base',(0,0,0),(0,0,.49))
bone('Hips',(0,0,.72),(0,0,1.42),'Base')
bone('Spine',(0,0,1.42),(0,0,2.72),'Hips')
bone('Chest',(0,0,2.72),(0,0,4.04),'Spine')
bone('Carapace',(0,.78,2.86),(0,1.81,2.86),'Chest')
bone('Cowl',(0,0,3.93),(0,0,4.28),'Chest')
bone('Neck',(0,-.11,4.01),(0,-.22,4.94),'Chest')
bone('Head',(0,-.22,4.94),(0,-.26,6.61),'Neck')
bone('Look',(0,-2.34,5.6),(0,-2.78,5.6),'Head')
def side(s):return '.L' if s>0 else '.R'
for s in (-1,1):
    e=side(s)
    shoulder=(s*1.202,-.113,3.65)
    elbow=(s*1.66,-.221,2.614)
    wrist=(s*1.727,-.535,1.585)
    bone('Clavicle'+e,(s*.44,-.08,3.67),shoulder,'Chest')
    bone('Arm'+e,shoulder,elbow,'Clavicle'+e)
    bone('Elbow'+e,elbow,wrist,'Arm'+e)
    bone('Wrist'+e,wrist,(s*1.709,-.599,1.262),'Elbow'+e)
    for j,x in enumerate([1.465,1.709,1.93]):
        bone('Finger%d'%j+e,(s*x,-.663,1.256),(s*(x-.035),-.696,.944),'Wrist'+e)
    bone('Thumb'+e,(s*1.525,-.696,1.45),(s*1.452,-.92,1.18),'Wrist'+e)
    bone('Thigh'+e,(s*.63,0,1.315),(s*.65,-.067,.846),'Hips')
    bone('Shin'+e,(s*.65,-.067,.846),(s*.67,-.015,.43),'Thigh'+e)
    bone('Foot'+e,(s*.67,-.015,.43),(s*.77,-.925,.18),'Shin'+e)
    q=bpy.data.objects['Cord opening'+('.001' if s>0 else '')].location.copy()
    bone('Cord'+e,q,(q.x,-1.244,2.88+s*.059),'Cowl')
bpy.ops.object.mode_set(mode='OBJECT')
pb=rig.pose.bones
for b in pb:
    b.rotation_mode='QUATERNION'
    b.bone.color.palette='THEME03' if b.name.endswith('.L') else 'THEME04' if b.name.endswith('.R') else 'THEME09'
def parent(o,name):
    w=o.matrix_world.copy();o.parent=rig;o.parent_type='BONE';o.parent_bone=name
    o.matrix_parent_inverse=(rig.matrix_world@pb[name].matrix@mathutils.Matrix.Translation((0,pb[name].length,0))).inverted()
    o.matrix_basis=w
import mathutils
def blend(a,b,x):
    t=max(0,min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)
def bind(o,fn):
    vg={}
    for v in o.data.vertices:
        weights=fn(*v.co)
        for key,w in weights.items():
            if w<.000001:continue
            if key not in vg:vg[key]=o.vertex_groups.new(name=key)
            vg[key].add([v.index],w,'REPLACE')
    m=o.modifiers.new('Boon • deformation','ARMATURE')
    m.object=rig;m.use_deform_preserve_volume=True
    o.modifiers.move(len(o.modifiers)-1,0)
for o in cols[1].objects:parent(o,'Head')
for o in cols[7].objects:parent(o,'Carapace')
for o in cols[4].objects:
    if o.name.startswith('Pullover'):
        def torso(x,y,z):
            a=blend(1.06,2.08,z);c=blend(2.22,3.56,z)
            return {'Hips':1-a,'Spine':a-c,'Chest':c}
        bind(o,torso)
    elif o.name.startswith(('Bound edge','Waistband')):parent(o,'Hips')
    elif o.name.startswith(('Cotton','Stopper','Loose','Aglet','Knot')):
        parent(o,'Cord'+('.L' if o.name.endswith('.001') else '.R'))
    else:parent(o,'Cowl')
def which(o):
    return side(sum(p[0] for p in o.bound_box))
for o in cols[5].objects:
    e=which(o)
    if o.name.startswith('Sleeve'):
        def sleeve(x,y,z):
            top=blend(3.602,4.28,z)*.3
            elbow=blend(3.05,2.231,z)
            return {'Clavicle'+e:top,'Arm'+e:1-top-elbow,'Elbow'+e:elbow}
        bind(o,sleeve)
    elif o.name.startswith('Relaxed'):
        def fingers(x,y,z):
            thumb=blend(-.73,-.886,y)*blend(1.649,1.473,abs(x))*blend(1.49,1.174,z)
            curl=blend(1.245,1.011,z)*(1-thumb)
            ws=[exp(-((abs(x)-p)/.086)**2) for p in (1.465,1.709,1.93)]
            weights={'Wrist'+e:1-thumb-curl,'Thumb'+e:thumb}
            for j,w in enumerate(ws):weights['Finger%d'%j+e]=curl*w/sum(ws)
            return weights
        bind(o,fingers)
    else:parent(o,'Elbow'+e)
for o in cols[6].objects:
    e=which(o)
    def legs(x,y,z):
        a=blend(.29,.64,z);b=blend(.702,1.019,z)
        return {'Foot'+e:1-a,'Shin'+e:a-b,'Thigh'+e:b}
    bind(o,legs)
# All facial controls live on the armature. Native drivers need no scripts on playback.
def prop(name,v,low=0,high=1):
    rig[name]=float(v)
    rig.id_properties_ui(name).update(min=float(low),max=float(high),default=float(v))
for k in ['Eye.L','Eye.R']:prop(k,.68)
for k in ['Brow.L','Brow.R','Smile']:prop(k,0,-1,1)
prop('Yawn',0)
def drive(block,key,expr,vars):
    d=block.driver_add(key).driver;d.type='SCRIPTED'
    for name,path in vars.items():
        var=d.variables.new();var.name=name;var.type='SINGLE_PROP';var.targets[0].id=rig;var.targets[0].data_path='["'+path+'"]'
    d.expression=expr
def surface(name,pts,n,m):
    faceset=[(j,j+1,j+1+n,j+n) for j in range(len(pts)-n) if j%n<n-1]
    data=bpy.data.meshes.new(name)
    data.from_pydata(pts,[],faceset);data.materials.append(m)
    data.update()
    for f in data.polygons:f.use_smooth=True
    o=bpy.data.objects.new(name,data);faces.objects.link(o)
    parent(o,'Head')
    o.shape_key_add(name='Basis')
    return o
def key(o,name,pts,expr,vars):
    k=o.shape_key_add(name=name,from_mix=False)
    for v,p in zip(k.data,pts):v.co=p
    drive(k,'value',expr,vars)
def shapes(name,fn,n,material,ctrl,steps):
    o=surface(name,fn(steps[0]),n,material)
    for i,at in enumerate(steps[1:],1):
        a=steps[i-1]
        k='min(1,max(0,(v-('+str(a)+'))/'+str(at-a)+'))'
        if i+1<len(steps):
            b=steps[i+1];k='('+k+')*min(1,max(0,('+str(b)+'-v)/'+str(b-at)+'))'
        key(o,'%s %d'%(ctrl,round(at*100)),fn(at),k,{'v':ctrl})
    return o
def zone(z):
    t=(z-5.68)/1.278
    v=sqrt(max(.000001,1-t*t))
    return 1.463*v*(1-.066*t),1.334*v,-.26-.205*exp(-((t+.46)/.41)**2)
def surf(x,z,lift=0):
    w,d,cy=zone(z)
    return (x,cy-d*sqrt(max(.00001,1-(x/w)**2))-lift,z)
def sphere(a,z,pad=0):
    w,d,cy=zone(z)
    return ((w+pad)*sin(a),cy-(d+pad)*cos(a),z)

ink=bpy.data.materials['Soft ink']
crease=bpy.data.materials['Cheek freckles']

# The pupil is projected in the local space of the Look bone. The eyelids clip it naturally.
target=bpy.data.objects.new('Eye projection • follows Look',None)
controls.objects.link(target);target.empty_display_size=.07
parent(target,'Look')
def eye_paint(s):
    m=bpy.data.materials['Eyes  •  custard'].copy();m.name='Animated eyes'+side(s)
    t=m.node_tree;nodes=t.nodes
    b=nodes['Principled BSDF']
    def node(kind,x,y):
        o=nodes.new(kind);o.location=(x,y);return o
    co=node('ShaderNodeTexCoord',-1260,0);co.object=target
    def dot(x,z,w,h,row):
        sub=node('ShaderNodeVectorMath',-1050,row);sub.operation='SUBTRACT'
        sub.inputs[1].default_value=(x,0,z)
        t.links.new(co.outputs['Object'],sub.inputs[0])
        mul=node('ShaderNodeVectorMath',-855,row);mul.operation='MULTIPLY'
        mul.inputs[1].default_value=(1/w,0,1/h)
        t.links.new(sub.outputs[0],mul.inputs[0])
        length=node('ShaderNodeVectorMath',-660,row);length.operation='LENGTH'
        t.links.new(mul.outputs[0],length.inputs[0])
        remap=node('ShaderNodeMapRange',-465,row)
        remap.inputs[1].default_value=.95;remap.inputs[2].default_value=1.028
        remap.inputs[3].default_value=1;remap.inputs[4].default_value=0
        t.links.new(length.outputs['Value'],remap.inputs[0]);return remap.outputs[0]
    x=s*.565
    iris=dot(x,5.56,.138,.199,400)
    glint=dot(x-.046,5.647,.031,.029,70)
    little=dot(x+.036,5.60,.012,.012,-260)
    spots=node('ShaderNodeMath',-234,-230);spots.operation='MAXIMUM'
    t.links.new(glint,spots.inputs[0]);t.links.new(little,spots.inputs[1])
    dark=node('ShaderNodeMixRGB',-212,365)
    dark.inputs[1].default_value=b.inputs['Base Color'].default_value[:]
    dark.inputs[2].default_value=(.0012,.011,.019,1)
    t.links.new(iris,dark.inputs[0])
    light=node('ShaderNodeMixRGB',-20,300);light.inputs[2].default_value=(1.35,1.3,1.13,1)
    t.links.new(spots.outputs[0],light.inputs[0]);t.links.new(dark.outputs[0],light.inputs[1])
    t.links.new(light.outputs[0],b.inputs['Base Color']);b.inputs['Roughness'].default_value=.315
    return m
N=53
def grid(f,k=1):
    return [f(sin((i/(N-1)-.5)*pi),j/k) for j in range(k+1) for i in range(N)]
for s in (-1,1):
    e=side(s);eye='Eye'+e
    levels=[0,.18,.36,.52,.68,.8,.9,1.]
    def patch(u,v,h):
        return sphere(s*.447+u*.35,5.646+.515*v,.014+h+.072*max(0,1-u*u-v*v))
    def lid(u,q):
        radius=sqrt(max(0,1-u*u))
        rest=-.53*radius**1.55-.026*u*s*radius
        lower=rest+min(q/.55,1)*(-radius-rest)
        middle=min(radius,.282+.042*s+.071*(1-u*u)-.071*u*s)
        upper=rest+(middle-rest)*min(q/.68,1)+max(0,(q-.68)/.32)*(radius-middle)
        return lower,upper
    def sclera(q):
        def pt(u,j):
            lo,hi=lid(u,q)
            return patch(u,lo+(hi-lo)*j,0)
        return grid(pt,16)
    shapes('Eye'+e,sclera,N,eye_paint(s),eye,levels)
    for upper in (0,1):
        def line(q):
            def pt(u,j):
                lo,hi=lid(u,q)
                v=hi if upper else lo
                width=(.059+.012*(1-q) if upper else .04)*(.28+.72*(1-u*u)**.32)
                a=u+(2*j-1)*u*width*(q if upper else -q)
                return patch(a,v+(2*j-1)*width,.011+upper*.008)
            return grid(pt,3)
        shapes(('Upper lid' if upper else 'Lower lid')+e,line,N,ink,eye,levels)
    def arch(q):
        def pt(u,j):
            v=.991*sqrt(max(0,1-u*u))
            return sphere(s*.447+.294*u,5.646+.491*v+(j-.5)*.026*(1-u*u),.009-.049*blend(.73,.99,q))
        return grid(pt)
    shapes('Lid crease'+e,arch,N,crease,eye,levels)
    def eyebrow(q):
        def pt(u,j):
            v=(u*s+1)/2
            z=6.346+.124*sin(pi*v)+s*.035-.103*v+q*(.126-.098*u*s)
            return sphere(s*(.215+.59*v),z+(2*j-1)*.056*max(0,sin(pi*v))**.63,.018)
        return grid(pt,3)
    shapes('Brow'+e,eyebrow,N,ink,'Brow'+e,[-1,-.5,0,.5,1])
def color(name,rgb):
    m=ink.copy();m.name=name
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=rgb
    m.diffuse_color=rgb;return m
inside=color('Yawn • velvet',(.053,.008,.019,1))
tongue=color('Yawn • coral',(.67,.12,.087,1))
def mouth(u,j,open,smile,part):
    r=sqrt(max(0,1-u*u))
    z=4.91+(.022*u+.105*u*u)*smile
    x=u*(.185+.058*smile+.052*open)
    if part==0:
        z+=open*(-.067+.202*(2*j-1)*r)
    elif part==1:
        z+=open*(-.099+.225*r)+(j-.5)*(.048+.017*open)*r
    elif part==2:
        z+=open*(-.067-.202*r)+(j-.5)*.045*r
    else:
        x*=.795
        z+=open*(-.067-.198*sqrt(1-.795**2*u*u)+.106*r*j)
    return surf(x,z,[.015,.03,.029,.021][part])
for part,(name,material) in enumerate([('Yawn',inside),('Smile',ink),('Lip',ink),('Tongue',tongue)]):
    def lips(a,b):return grid(lambda u,j:mouth(u,j,a,b,part),8)
    o=surface(name,lips(0,0),N,material)
    for weight in (-1,1):
        key(o,'Smile' if weight>0 else 'Frown',lips(0,weight),'max(0,v*%d)'%weight,{'v':'Smile'})
    for i in range(1,6):
        key(o,'Yawn %02d'%i,lips(i/5,0),'max(0,1-abs(v*5-%d))'%i,{'v':'Yawn'})

# One continuous take. Values below are in degrees in rest space, +Z up.
sc.frame_start=1;sc.frame_end=240
sc.render.fps=24;sc.render.fps_base=1
sc.timeline_markers.clear()
for f,name in [(1,'Asleep'),(40,'Stir'),(69,'One eye opens'),(94,'Inhale'),(121,'Yawn'),(140,'Stretch'),(177,'Settle'),(199,'Eye contact'),(218,'Smile')]:
    sc.timeline_markers.new(name,frame=f)
def motion(name,keys):
    b=pb[name];basis=arm.bones[name].matrix_local.to_3x3()
    prev=None
    for row in keys:
        f,x,y,z=row[:4]
        m=Euler([radians(v) for v in (x,y,z)],'XZY').to_matrix()
        q=(basis.inverted()@m@basis).to_quaternion()
        if prev and q.dot(prev)<0:q.negate()
        b.rotation_quaternion=q;prev=q
        b.keyframe_insert('rotation_quaternion',frame=f,group=name)
        if len(row)>4:
            b.location=basis.inverted()@Vector(row[4:7])
            b.keyframe_insert('location',frame=f,group=name)
def track(k,vals):
    for f,v in vals:
        rig[k]=float(v)
        rig.keyframe_insert('["'+k+'"]',frame=f,group='Expression')
def position(name,keys):
    motion(name,[(f,0,0,0,*v) for f,*v in keys])
position('Spine',[(f,0,0,h) for f,h in [(1,-.035),(26,.012),(52,-.044),(76,.018),(88,0),(114,.07),(135,.068),(153,.057),(178,-.044),(195,.01),(216,-.009),(238,.016)]])
motion('Chest',[(1,4,0,2),(26,2,0,2),(53,4,0,1),(74,1,0,0),(91,2,0,0),(111,-2,-1,0),(136,-5,2,-3),(152,-3,1,-3),(179,3,-1,1),(196,0,0,-2),(219,1,0,-3),(240,0,0,-3)])
# Let his heels rise on the inhale. Counter-rotate the ankles around the toe pads.
position('Hips',[(f,0,y,z) for f,y,z in [(1,0,0),(108,0,0),(125,-.023,.055),(140,-.049,.108),(152,-.038,.084),(170,0,0),(240,0,0)]])
for dside in ['.L','.R']:
    motion('Foot'+dside,[(1,0,0,0),(108,0,0,0),(125,3.7,0,0),(140,7.25,0,0),(152,5.63,0,0),(170,0,0,0),(240,0,0,0)])
motion('Carapace',[(1,-1,0,0),(56,-1,0,0),(136,2,0,0),(182,-1,0,0),(217,0,0,0)])
motion('Neck',[(1,4,-1,-2),(36,5,-1,-2),(60,3,-1,-1),(83,1,0,0),(100,3,0,0),(126,-3,0,0),(151,-1,0,0),(178,3,0,-2),(199,0,-1,-3),(224,0,0,-4)])
motion('Head',[
 (1,10,-8,4),(24,9,-7,4),(47,13,-8,3),(61,9,-6,3),(73,4,-5,4),(84,6,-4,6),
 (94,7,-3,6),(106,-1,1,5),(119,-9,2,3),(135,-9,4,-1),(148,-4,3,-2),
 (165,1,-1,-1),(177,7,-4,3),(188,3,-2,4),(194,0,-1,1),(203,-6,-2,-9),
 (211,-3,-4,-7),(220,-3,-5,-7),(234,-4,-4,-7),(240,-4,-4,-7)])
motion('Cowl',[(1,1,-1,0),(51,1,-2,0),(80,0,0,0),(100,.6,0,0),(133,-2,1,0),(151,-1,0,0),(179,1,0,0),(211,0,0,-1)])
position('Look',[(1,0,0,-.09),(62,0,0,-.083),(72,.066,0,-.05),(85,.078,0,-.083),
 (95,.069,0,-.06),(113,0,0,.033),(154,0,0,0),(176,.057,0,-.07),(186,.066,0,-.055),
 (191,-.169,0,.082),(199,-.063,0,.061),(206,.02,0,.036),(215,.019,0,.024),(235,.021,0,.028)])
track('Smile',[(1,-.12),(53,-.19),(74,-.07),(88,-.14),(104,0),(159,0),(180,-.05),(196,.12),(214,.93),(225,1),(240,.92)])
track('Yawn',[(1,0),(88,0),(99,.12),(106,.36),(119,.94),(129,1),(140,.84),(155,.29),(163,.045),(174,0),(240,0)])
for s in [-1,1]:
    e=side(s);d=3*s
    track('Eye'+e,[(1,0),(48+d,0),(60+d,.24),(67+d,.36),(74+d,.575),(81,.459),(89,.58),(95,.51),(104+d,0),(149+d,0),(162+d,.38),(179,.51),(186,.55),(194,.89),(203,.94),(207,.92),(210,0),(214,.731),(227,.676),(240,.705)])
    track('Brow'+e,[(1,-.54),(51,-.62),(69+d,.33+s*.36),(84,-.08),(97,-.38),(110,-.65),(127,.31),(141,.26),(166,-.26),(185,.01),(195,.81),(205,.67),(211,.22),(218,.28+s*.32),(240,.16+s*.22)])
    motion('Clavicle'+e,[(1,0,0,0),(23,0,-s*1,0),(49,0,0,0),(76,0,-s*1,0),(93,0,0,0),
        (114+d,0,-s*5,-s*3),(134+d,0,-s*12,-s*2),(150+d,0,-s*10,0),(177,0,2*s,0),(191,0,0,0),(240,0,0,0)])
    motion('Arm'+e,[(1,-5,s*2,0),(27,-5,0,0),(49,-6,s*2,0),(69,-4,0,0),(89,-5,s*2,0),
        (102+d,-12,-s*9,0),(116+d,-21,-s*48,0),(131+d,-14,-s*(85-5*s),0),
        (142+d,-7,-s*(105-3*s),0),(151+d,-7,-s*(100-3*s),0),(165+d,-16,-s*50,0),
        (180+d,-12,0,0),(187+d,-6,s*3,0),(199,0,-s*2,0),(215,-2,0,0),(240,-2,-s,0)])
    motion('Elbow'+e,[(1,-6,3*s,0),(50,-5,3*s,0),(75,-1,s,0),(93,-7,2*s,0),
        (105+d,-19,-s*9,0),(119+d,-26,-s*44,0),(130+d,-13,-s*49,0),
        (143+d,-2,-s*25,0),(152+d,-6,-s*29,0),(168+d,-19,-s*25,0),
        (185+d,-11,4*s,0),(196,1,0,0),(213,-2,0,0),(240,-1,s,0)])
    motion('Wrist'+e,[(1,3,2*s,0),(94,3,0,0),(110+d,18,13*s,0),(129+d,-13,-8*s,s*7),(143+d,-9,-14*s,s*13),(154+d,5,-9*s,s*7),(174+d,9,13*s,s*8),(186+d,-8,-5*s,0),(204,2,0,0),(240,0,0,0)])
    for j in range(3):
        idx='Finger%d'%j+e
        motion(idx,[(1,5,0,0),(97,5,0,0),(116+d,17,0,0),(136+d,-16,-s*(j-1)*12,0),(148+d,-13,-s*(j-1)*10,0),(166+d,9,0,0),(183+d,4,0,0),(218,0,0,0)])
    motion('Thumb'+e,[(1,0,0,0),(103,0,0,0),(118+d,4,-4*s,0),(141+d,-9,14*s,-s*6),(161,-2,s*4,0),(182,3,-2*s,0),(205,0,0,0)])
    motion('Cord'+e,[(1,0,0,0),(24,0,1,0),(54,0,-1,0),(80,0,1,0),(98,0,-1,0),
        (117+d,-6,-5*s,0),(139+d,-9,2*s,0),(154+d,-6,-2*s,0),(171+d,-4,6*s,0),(181+d,-1,-5*s,0),(191+d,-3,2*s,0),(205,0,-s*2,0),(225,0,0,0)])
rig.animation_data.action.name='Boon • First light | Wake, stretch and smile'

cam=sc.camera;cam.animation_data_clear();cam.name='First light • performance camera'
for f,angle,dist,mid,alt in [(1,-23,7.93,3.47,3.1),(67,-21,7.78,3.45,3.12),(93,-19,7.94,3.52,3.25),(134,-15,8.88,3.61,3.19),(153,-14,8.96,3.615,3.1),(174,-13,8.7,3.548,3.01),(196,-13,8.14,3.434,3.02),(232,-13,7.97,3.416,3.14),(240,-13,7.97,3.416,3.14)]:
    cam.location=(24*sin(radians(angle)),-24*cos(radians(angle)),mid+alt)
    cam.rotation_euler=(Vector((0,0,mid))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.ortho_scale=dist
    cam.data.keyframe_insert('ortho_scale',frame=f)
    for path in ['location','rotation_euler']:cam.keyframe_insert(path,frame=f)
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='OPTIX';prefs.refresh_devices()
for dev in prefs.devices:dev.use=dev.type=='OPTIX'
sc.cycles.device='GPU' if any(dev.use for dev in prefs.devices) else 'CPU'
sc.cycles.samples=8;sc.cycles.use_denoising=True
sc.cycles.use_adaptive_sampling=False
sc.cycles.denoiser='OPTIX' if sc.cycles.device=='GPU' else 'OPENIMAGEDENOISE'
sc.render.use_persistent_data=True
sc.render.resolution_x=sc.render.resolution_y=540
sc.render.resolution_percentage=100
sc.frame_set(1)
for k in ['Turntable','Stage','Expressions']:
    if k in sc:del sc[k]
sc['Design']='MyBoon • Rig 01 / First light'
sc['Controls']='Pose the named bones. Object custom properties on BOON control Eye.L, Eye.R, Brow.L, Brow.R, Smile and Yawn. Move Look in X and Z to aim the eyes.'
sc['Timeline']='1 to 240 • 24 fps • camera and figure have separate animation actions.'
if mode=='draft':
    for f in [48,60,77,95,108,117,136,143,150,162,171,198,207,210,215,227]:
        sc.frame_set(f)
        sc.render.filepath=str(out/('study%03d.png'%f))
        bpy.ops.render.render(write_still=True)
elif mode=='final':
    sc.render.resolution_x=sc.render.resolution_y=960
    sc.cycles.samples=16
    sc.render.filepath='//First-light/frame-'
    sc.frame_set(1)
    sc.name='Boon • First light'
    sc.cycles.samples=12
    for name in ['Face and head','Body','Arms','Hands','Feet','Clothing']:
        arm.collections.new(name)
    for b in arm.bones:
        targetgroup='Body'
        if b.name.startswith(('Head','Neck','Look')):targetgroup='Face and head'
        elif b.name.startswith(('Clavicle','Arm','Elbow')):targetgroup='Arms'
        elif b.name.startswith(('Wrist','Finger','Thumb')):targetgroup='Hands'
        elif b.name.startswith(('Thigh','Shin','Foot')):targetgroup='Feet'
        elif b.name.startswith(('Cowl','Cord')):targetgroup='Clothing'
        arm.collections[targetgroup].assign(b)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                view=area.spaces.active
                view.region_3d.view_perspective='CAMERA'
                view.region_3d.view_camera_zoom=7
                view.shading.color_type='MATERIAL'
            if area.type=='PROPERTIES':
                area.spaces.active.context='OBJECT'
    # The rig includes a guide for later animators, inside the file.
    note=bpy.data.texts.new('01  •  Boon controls')
    note.write('''FIRST LIGHT    /    MYBOON
24 fps    •    frames 1 to 240
Use Rendered shading for the moving pupils and the full fabric materials.
The Look bone moves both pupils in head space. Use world X and Z near the rest pose.
The rig object holds the eyelid, eyebrow, smile and yawn sliders under Custom Properties.
Zero closes an eye. 0.68 is the familiar sleepy look. 1 is fully awake.
Set Smile to zero for a full yawn. Positive values curl the mouth upward.
Turn viewport overlays on to see the controls. Bone groups separate the hands and clothing.
Arm, elbow, wrist and digit rotations are local. The glove-like digits support subtle curls.
The feet use forward kinematics. Counter-rotate them when lifting the hips.
The cords swing around their eyelets. The shell follows the chest.
Duplicate the First Light action before editing the performance.
''')
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Boon-rig-01.blend'),compress=True)
