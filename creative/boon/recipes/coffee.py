"""The final sip. Use with One-story.blend in Blender 5.2."""
import bpy, math
from pathlib import Path
from mathutils import Vector, Euler
from math import radians,sqrt,sin,cos
sc=bpy.context.scene
sc.name="Boon • Morning ink"
cam=sc.camera
rig=next(o for o in sc.objects if o.type=='ARMATURE')
arm=rig.data;pb=rig.pose.bones
f=480
sc.frame_set(f)
def side(s):return '.L' if s>0 else '.R'
def motion(name,keys):
    b=pb[name];basis=arm.bones[name].matrix_local.to_3x3()
    prev=None
    for row in keys:
        f,x,y,z=row[:4]
        if name=='Head':z-=(9.8 if f<40 else 13.7 if f<130 else 8.1)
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


def ease(t):
    t=min(1,max(0,t));return (3-2*t)*t*t
def mix(a,b,t):return a+(b-a)*t
def quat(x,y,z):return Euler([radians(i) for i in (x,y,z)],'XYZ').to_quaternion()
def side(s):return '.L' if s>0 else '.R'


def wrist(s):return Vector((-s*.934,.136,-.695))
def keys(o,loc,q,f):
    o.location=loc;o.rotation_mode='QUATERNION';o.rotation_quaternion=q
    o.keyframe_insert('location',frame=f);o.keyframe_insert('rotation_quaternion',frame=f)
def rot(name,q,f):
    b=pb[name];basis=arm.bones[name].matrix_local.to_quaternion()
    delta=basis.inverted()@q@basis
    if b.rotation_quaternion.dot(delta)<0:delta.negate()
    b.rotation_quaternion=delta;b.keyframe_insert('rotation_quaternion',frame=f,group=name)
def solve(s,goal,f):
    e=side(s)
    basis=pb['Clavicle'+e].matrix@arm.bones['Clavicle'+e].matrix_local.inverted()
    a=arm.bones['Arm'+e];b=arm.bones['Elbow'+e]
    root=a.head_local;aim=basis.inverted()@goal-root
    distance=aim.length;axis=aim.normalized()
    dist=min(distance,a.length+b.length-.009)
    pole=Vector((s*.68,.071,-1))
    outward=(pole-axis*axis.dot(pole)).normalized()
    near=(a.length*a.length-b.length*b.length+dist**2)/(2*dist)
    up=axis*near+outward*sqrt(max(0,a.length**2-near**2))
    low=axis*dist-up
    qa=(a.tail_local-a.head_local).rotation_difference(up)
    qb=(qa@(b.tail_local-b.head_local)).rotation_difference(low)
    rot(a.name,qa,f);rot(b.name,qa.inverted()@qb@qa,f)
    if distance-dist>.004 and (f%4==0): print('Reach',f,s,round(distance-dist,4))
    return max(0,distance-dist)


sc.frame_end=720
sc.name='Boon • Caught up'
sc['Timeline']='Pickup → noise → developing story → market preview → coffee'
for frame,label in [(481,'Take action'),(546,'Tap Phoenix'),(580,'Settle'),(602,'Coffee'),(628,'Sip'),(667,'Caught up')]:
    sc.timeline_markers.new(label,frame=frame)
for n,x,y,z,tx,tz in [(510,-4.861,-8.41,5.44,.12,4.64),(560,-4.63,-8.595,5.547,.112,4.59),(602,-4.28,-8.936,5.577,.047,4.512),(635,-4.083,-8.758,5.525,-.059,4.565),(680,-4.12,-8.671,5.481,-.068,4.587),(720,-4.148,-8.632,5.48,-.068,4.613)]:
    cam.location=(x,y,z)
    cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler()
    for path in ['location','rotation_euler']:cam.keyframe_insert(path,frame=n)
for o in [bpy.data.objects['Window and bedding'],bpy.data.objects['Duvet • front']]:
    for n,mag in [(518,1.073),(600,1.013),(686,1.031),(720,1.036)]:
        o.scale=(mag,mag,1);o.keyframe_insert('scale',frame=n)
motion('Head',[(493,6,0,-9),(508,1,5,-14),(525,3,2,-8),(538,7,-2,-4),(548,9,-3,-2),(556,3,-3,-3),(566,6,-1,-2),(582,8,3,-10),(593,11,5,-16),(605,8,1,-12),(621,5,-1,-6),(629,3,-1,-6),(643,-3,-2,-5),(651,-1,-2,-4),(662,6,1,-5),(675,2,4,-10),(694,0,4,-14),(720,1,2,-13)])
motion('Chest',[(509,1,-1,-2),(529,2,1,0),(546,4,0,0),(567,2,0,0),(595,6,-4,-5),(619,3,1,-1),(643,-1,1,0),(660,3,1,0),(680,1,0,-1),(720,1,1,0)])
motion('Cowl',[(515,0,-1,0),(551,2,1,0),(594,3,-2,-2),(628,1,1,0),(645,-2,0,0),(661,2,1,0),(690,0,1,-1),(720,1,0,0)])
for s in [-1,1]:
    e=side(s)
    motion('Cord'+e,[(525,0,-2,0),(553,1,2,1),(594,3,-2,-2),(608,0,3,1),(639,1,0,-2),(657,2,-2,-1),(678,1,1,1),(720,0,0,0)])
    track('Eye'+e,[(491,.65),(497,.93),(516,.82),(526,.78),(531,0),(535,.72),(546,.67),(556,.88),(566,.76),(580,.73),(599,.63),(619,.69),(626,.38),(630,0),(652,0),(662,.44),(670,.88),(674,.96),(685,.875),(696,.06),(701,.02),(705,.87),(720,.87)])
    track('Brow'+e,[(490,.15),(511,.48+s*.25),(524,.38-s*.16),(539,.16),(549,-.042),(558,.56),(575,.27),(591,.13+s*.28),(613,.21),(630,-.5),(650,-.31),(659,.072),(673,.89),(683,.37+s*.15),(699,.21),(710,.55+s*.24),(720,.48+s*.18)])
track('Smile',[(491,.49),(508,.66),(527,.48),(542,.23),(560,.69),(577,.86),(609,.35),(623,.02),(646,-.12),(651,0),(663,.49),(674,1),(687,.89),(701,1),(720,.93)])
track('Yawn',[(481,0),(620,0),(627,.087),(645,.102),(652,0),(720,0)])
motion('Look',[(n,0,0,0,x,0,z) for n,x,z in [(489,.033,-.14),(499,-.154,.04),(511,-.12,-.025),(523,-.087,-.04),(536,.064,-.14),(547,.074,-.14),(558,.049,-.094),(572,.058,-.117),(584,-.16,-.144),(600,-.175,-.186),(616,-.027,-.165),(630,.018,-.151),(657,-.093,-.139),(670,-.092,.009),(677,-.017,0),(720,-.023,-.005)]])
motion('Spine',[(n,0,0,0,0,0,z) for n,z in [(502,.019),(540,-.033),(558,.034),(595,-.066),(616,-.025),(639,.071),(662,-.036),(680,.012),(706,-.029),(720,-.006)]])
out=Path(__file__).resolve().parent.parent/'out'
out.mkdir(parents=True,exist_ok=True)
sc.frame_set(480)

# Build a turned mug from its profile and keep it separate from the grip.
from math import tau, pi
def attach(o):
    for c in list(o.users_collection):c.objects.unlink(o)
    group.objects.link(o);return o
group=bpy.data.collections.new('15   /   First sip')
sc.collection.children.link(group)
def finish(o,name,m):
    o.name=name;o.data.name=name
    o.data.materials.append(m)
    if o.type=='MESH':
        for p in o.data.polygons:p.use_smooth=True
    return attach(o)
def subdiv(o,n=1):
    sub=o.modifiers.new('Soft silhouette','SUBSURF')
    sub.levels=n;sub.render_levels=n
    return o
def mesh(name,vs,fs,m,sub=0):
    geo=bpy.data.meshes.new(name);geo.from_pydata(vs,[],fs);geo.update()
    ob=finish(bpy.data.objects.new(name,geo),name,m)
    if sub: subdiv(ob,sub)
    return ob
def ball(name,pos,scale,m,angle=(0,0,0),res=40):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=res, ring_count=res//2, location=pos)
    o=finish(bpy.context.object,name,m);o.scale=scale;o.rotation_euler=angle
    return o
def line(name,pts,m,radius=.025,widths=None,closed=False):
    cu=bpy.data.curves.new(name,'CURVE');cu.dimensions='3D'
    cu.resolution_u=6;cu.bevel_depth=radius;cu.bevel_resolution=3;cu.use_fill_caps=True
    sp=cu.splines.new('BEZIER');sp.bezier_points.add(len(pts)-1);sp.use_cyclic_u=closed
    for i,(p,v) in enumerate(zip(sp.bezier_points,pts)):
        p.co=v;p.handle_left_type=p.handle_right_type='AUTO'
        if widths:p.radius=widths[i]
    return finish(bpy.data.objects.new(name,cu),name,m)
def sample(n=64):return [tau*i/n for i in range(n)]
def loft(name,rows,m,sub=1,cap=True,loop=False):
    n=len(rows[0]);k=len(rows)
    faces=[(j*n+i,j*n+(i+1)%n,((j+1)%k)*n+(i+1)%n,((j+1)%k)*n+i) for j in range(k if loop else k-1) for i in range(n)]
    if cap:faces.extend([tuple(reversed(range(n))),tuple(range((k-1)*n,k*n))])
    return mesh(name,[v for row in rows for v in row],faces,m,sub)

def empty(name):
    o=bpy.data.objects.new(name,None);group.objects.link(o);o.empty_display_size=.16
    return o

mug=empty('Coffee • handle pivot')
def material(pref):return next(m for m in bpy.data.materials if m.name.startswith(pref))
gold=material('Eyelets  ')
navy=material('Soft ink')
cream=material('Cord  ')
coffee=material('Yawn • velvet')
def turn(name,rings,material):
    return loft(name,[[(cos(a)*r,sin(a)*r,z) for a in sample(84)] for r,z in rings],material,1)
turn('Mug • sunshine',[(.26,-.535),(.45,-.533),(.525,-.471),(.538,-.386),(.583,.283),(.592,.493),(.596,.566),(.567,.589),(.528,.567),(.52,.536),(.491,.217)],gold)
turn('Milk glaze',[(.5,.445),(.57,.518),(.6,.54),(.598,.58),(.55,.604),(.523,.58),(.51,.53),(.51,.33)],cream)
turn('Coffee',[(.512,.49),(.519,.52),(.507,.528),(.12,.528)],coffee)
turn('Rim',[(.589,.492),(.599,.5),(.599,.52),(.593,.533)],navy)
turn('Base stripe',[(.514,-.44),(.539,-.423),(.54,-.394),(.532,-.391)],navy)
line('Handle',[(-.513,0,.308),(-.853,0,.355),(-1.02,0,.166),(-.947,0,-.146),(-.53,0,-.364)],gold,.112)
def logoPath(coords):
    arr=[]
    for p in coords:
        a=(p[0]-.5)*1.34-.31
        z=.38*(p[1]-.5)+.071
        r=.571+.05*z
        arr.append((r*sin(a),-r*cos(a),z))
    line('gm. • ink',arr,navy,.034)
logoPath([(.33,.39),(.24,.29),(.092,.365),(.064,.596),(.16,.76),(.29,.759),(.346,.64),(.33,.41),(.324,.126),(.22,.024),(.068,.094)])
logoPath([(.45,.28),(.45,.77)])
logoPath([(.45,.56),(.51,.757),(.61,.759),(.65,.56),(.65,.28)])
logoPath([(.65,.56),(.716,.76),(.809,.75),(.843,.57),(.843,.28)])
ball('Dot on glaze',(.182,-.54,-.007),(.043,.045,.043),navy)
for o in list(group.objects):
    if o!=mug:o.parent=mug

# Lock each wrist to a prop. Switch the right hand during the reach below the quilt.
phone=bpy.data.objects['Seeker | hero prop']
p=phone.location.copy()
q=phone.rotation_quaternion.copy()
swipe=next(m.shape_keys.key_blocks['Swipe'] for m in bpy.data.meshes if m.shape_keys and 'Swipe' in m.shape_keys.key_blocks)
right=bpy.data.objects['Grip.R']
keys(mug,Vector((-.965,-.7,.12)),quat(0,0,0),480)
release=[o.data.shape_keys.key_blocks['Release'] for o in right.children if o.type=='MESH' and o.data.shape_keys and 'Release' in o.data.shape_keys.key_blocks]
mx=0
for f in range(481,721):
    sc.frame_set(f)
    def ramp(a,b):return ease((f-a)/(b-a))
    def hump(a,b,c):return ramp(a,b)-ramp(b,c)
    tap=hump(482,491,499)+hump(539,546,555)
    easeOut=ramp(563,594)
    lower=ramp(575,607)
    blink=hump(539,548,564)
    swipe.value=tap
    swipe.keyframe_insert('value',frame=f)
    pos=p+Vector((.574*easeOut+.14*lower,.39*lower,-.052*hump(500,526,545)+.086*tap-.738*lower+.028*sin((f-480)/9)))
    rotq=q@quat(-5*lower+3*tap,13*lower-3*blink,7*easeOut)
    keys(phone,pos,rotq,f)
    left=pos+rotq@wrist(1)
    keys(bpy.data.objects['Grip.L'],left,rotq,f)
    mx=max(mx,solve(1,left+Vector((.022,.188,-.066)),f))
    # Follow the mouth while the cup tilts. Compensate for the arc of the lip.
    mouth=bpy.data.objects['Smile']
    lip=sum([mouth.matrix_world@Vector(pt) for pt in mouth.bound_box],Vector())/8
    pick=ramp(583,615)
    sip=ramp(609,628)-ramp(648,672)
    tilt=hump(624,644,657)
    mq=quat(-4*pick-15*tilt,2*pick-3*sip,-4*sip)
    rest=Vector((-.87,-.74,1.81)).lerp(Vector((-.966,-2.196,3.677)),pick)
    rest+=Vector((-.166,-.034,.081))*sin(pick*pi)+Vector((0,0,.024*sin((f-594)/9)*pick))
    mp=rest.lerp(lip-mq@Vector((.025,.55,.577)),sip)
    mp.z-=1.69*(1-ramp(566,583))
    keys(mug,mp,mq,f)
    away=ramp(557,583)
    reach=ramp(556,575)
    loc=(pos+rotq@wrist(-1)).lerp(Vector((-1.78,-.672,1.759)),reach)
    loc+=Vector((-.35,-.032,-.08))*sin(reach*pi)
    loc=loc.lerp(mp+mq@Vector((-.965,.116,-.225)),ramp(575,583))
    qhand=rotq.slerp(mq@quat(0,0,180),away)
    keys(right,loc,qhand,f)
    for k in release:
        k.value=hump(554,566,583)*.87
        k.keyframe_insert('value',frame=f)
    mx=max(mx,solve(-1,loc+Vector((-.022,.188,-.066)),f))
print('Max reach error',mx,flush=True)
sc.frame_set(480)
sc.render.filepath='//Boon/frame-'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'Caught-up.blend'),compress=True)
