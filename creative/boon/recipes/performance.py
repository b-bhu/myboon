"""Continue Boon's ink performance. Run in Blender on a copy of Boon-ink-motion.blend."""
import bpy, math
from pathlib import Path
from mathutils import Vector, Euler
from math import radians,sqrt,sin,cos
sc=bpy.context.scene
sc.name="Boon • Morning ink"
cam=sc.camera
rig=next(o for o in sc.objects if o.type=='ARMATURE')
arm=rig.data;pb=rig.pose.bones
f=192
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
    return max(0,distance-dist)

sc.frame_end=480
sc.name='Boon • One developing story'
sc['Timeline']='1–192 Seeker pickup | 193–300 Noise | 301–397 Connection | 398–480 Read'
for n,label in [(193,'Scan'),(202,'BTC candles'),(228,'Article'),(251,'X reaction'),(269,'Telegram'),(302,'Pause'),(319,'Trace'),(354,'Collect'),(396,'One developing story'),(429,'Got it')]:
    sc.timeline_markers.new(label,frame=n)
# Pull the camera away from the handset and let the window fill with fragments.
for n,x,y,z,tx,tz in [(209,-4.95,-8.69,5.57,.135,4.8),(242,-4.708,-10.99,5.762,.115,5.047),(278,-4.38,-11.6,5.831,.13,5.14),(313,-4.14,-11.71,5.85,.128,5.15),(347,-4.29,-11.55,5.8,.119,5.10),(392,-4.91,-9.256,5.565,.108,4.777),(450,-4.95,-8.41,5.39,.117,4.663),(480,-4.93,-8.365,5.381,.117,4.65)]:
    cam.location=(x,y,z)
    cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler()
    for path in ['location','rotation_euler']:cam.keyframe_insert(path,frame=n)
for o in [bpy.data.objects['Window and bedding'],bpy.data.objects['Duvet • front']]:
    for n,mag in [(257,1.012),(315,1.003),(391,1.044),(480,1.065)]:
        o.scale=(mag,mag,1);o.keyframe_insert('scale',frame=n)
motion('Head',[(204,9,-2,-5),(215,2,-5,-15),(226,0,-6,-19),(235,2,-4,-16),(245,-4,4,3),(254,-3,6,5),(266,2,-5,-17),(273,4,-3,-19),(284,3,7,3),(296,-3,3,4),(305,-5,-1,-1),(315,8,2,-5),(323,1,4,5),(334,5,6,4),(347,-2,-5,-15),(362,0,-4,-18),(375,2,1,-12),(394,3,5,-18),(414,1,6,-16),(427,7,2,-8),(439,5,0,-6),(457,3,-1,-11),(480,4,-2,-10)])
motion('Chest',[(209,3,1,-1),(232,0,-3,-5),(252,-1,2,2),(273,1,-2,-3),(300,-3,3,1),(314,4,1,0),(330,1,2,1),(354,1,-2,-3),(395,1,-2,-4),(432,4,1,0),(456,1,0,0),(480,2,0,0)])
motion('Cowl',[(211,0,0,1),(238,-2,-1,-3),(254,1,2,1),(276,0,-1,-2),(303,-2,0,2),(329,1,2,-1),(362,1,0,-1),(400,0,-2,-1),(434,2,2,1),(480,1,0,1)])
for s in [-1,1]:
    e=side(s)
    motion('Cord'+e,[(227,1,-3*s,-2),(254,1,2,-1),(278,2,-2,-3),(307,-1,2,1),(327,2,0,2),(357,1,-2,-1),(406,0,-1,1),(437,2,1,0),(480,0,0,0)])
    track('Eye'+e,[(202,.71),(206,.045),(210,.76),(219,.92),(231,.87),(242,.99),(253,.89),(258,.17),(262,.84),(275,.85),(281,.99),(296,1),(305,.99),(311,0),(313,0),(320,.75),(332,.85),(346,.96),(367,.82),(378,.71),(393,.9),(407,.84),(417,.73),(422,.05),(426,.74),(441,.88),(450,.986),(466,.87),(480,.82)])
    track('Brow'+e,[(203,.14+s*.18),(222,.41+s*.26),(243,.65-s*.24),(260,.13-s*.41),(274,.46+s*.37),(291,.93),(305,.96),(312,-.48),(328,.37+s*.28),(355,.52-s*.3),(383,.26+s*.16),(407,.61-s*.29),(425,.14),(439,.33),(452,.78),(477,.4+s*.24)])
track('Smile',[(207,.48),(222,.04),(242,-.025),(262,-.14),(286,-.47),(300,-.55),(314,-.26),(332,-.081),(349,.03),(376,.22),(399,.37),(422,.39),(440,.84),(457,1),(480,.89)])
track('Yawn',[(220,0),(241,.082),(257,.03),(274,.023),(290,.185),(304,.167),(311,0),(362,0),(384,.06),(404,0),(480,0)])
motion('Look',[(n,0,0,0,x,0,z) for n,x,z in [
 (201,.06,-.166),(209,-.166,.061),(215,-.193,.102),(228,-.15,.086),(235,.159,.077),(247,.139,.12),(253,.119,.078),(260,-.16,-.071),(271,-.175,-.055),(278,.164,-.056),(286,.165,-.037),(293,-.065,.088),(301,.09,.085),(313,.046,-.159),(321,.162,.101),(333,.145,-.08),(340,.028,-.049),(347,-.196,.106),(355,-.144,.092),(372,-.162,.021),(385,-.171,.04),(404,-.09,.021),(414,-.166,-.086),(426,.085,-.158),(438,.038,-.135),(455,-.109,-.063),(470,-.069,-.037),(480,-.112,-.05)]])
motion('Spine',[(n,0,0,0,0,0,z) for n,z in [(207,-.036),(232,.032),(257,-.005),(281,.054),(304,.121),(313,-.067),(330,.015),(353,.046),(376,-.026),(401,.015),(425,-.041),(452,.057),(480,.002)]])
phone=bpy.data.objects['Seeker | hero prop']
sc.frame_set(192)
p=phone.location.copy()
q=phone.rotation_quaternion.copy()
swipe=next(m.shape_keys.key_blocks['Swipe'] for m in bpy.data.meshes if m.shape_keys and 'Swipe' in m.shape_keys.key_blocks)
for f in range(193,481):
    sc.frame_set(f)
    def ramp(a,b):return ease((f-a)/(b-a))
    def hump(a,b,c):return ramp(a,b)-ramp(b,c)
    right=hump(229,247,259)+hump(269,283,303)+hump(316,329,345)
    left=hump(202,221,238)+hump(252,265,281)+hump(333,369,426)
    pull=hump(207,241,310)+hump(311,346,391)
    jolt=hump(275,302,315)
    act=hump(194,204,214)+hump(304,314,324)+hump(416,429,442)
    settle=hump(387,411,433)
    swipe.value=act
    swipe.keyframe_insert('value',frame=f)
    pos=p+Vector((.075*right-.115*left,.069*pull-.102*jolt,-.121*pull-.137*jolt+.094*act-.085*settle+.039*sin((f-192)/10.4)))
    rotq=q@quat(4*pull-4*jolt,3*left-3*right-2*act,3*left-2*right)
    keys(phone,pos,rotq,f)
    for s in [-1,1]:
        loc=pos+rotq@wrist(s)
        keys(bpy.data.objects['Grip'+side(s)],loc,rotq,f)
        solve(s,loc+Vector((s*.022,.188,-.066)),f)
sc.frame_set(193)
sc.render.resolution_percentage=100
sc.render.use_persistent_data=True
out=Path(__file__).resolve().parent.parent/'out'
out.mkdir(parents=True,exist_ok=True)
sc.render.filepath='//Boon/frame-'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'One-story.blend'),compress=True)
