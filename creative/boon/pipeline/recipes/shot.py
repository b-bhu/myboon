"""Boon  /  Seeker 01. Build from Boon-rig-01.blend in Blender 5.2 LTS.
Run from MyBoon checkout. All images are embedded on save.
"""
import bpy, json, math, sys, os
from math import sin, cos, pi, sqrt, exp, atan2
from mathutils import Vector
from pathlib import Path
studio = Path(__file__).resolve().parents[2]
project = json.loads((studio / "project.json").read_text(encoding="utf-8"))
args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
mode = args[0] if args else 'draft'
output = Path(args[1]) if len(args)>1 else studio/'out'
output.mkdir(parents=True,exist_ok=True)

from mathutils import Quaternion,Matrix,Euler
from math import radians
sc=bpy.context.scene
sc.name='Boon • The handoff'
rig=next(o for o in sc.objects if o.type=='ARMATURE')
pb=rig.pose.bones;arm=rig.data
cam=sc.camera
for obj in [rig,cam,cam.data]:
    if obj.animation_data:
        if obj.animation_data.action:obj.animation_data.action.use_fake_user=True
        obj.animation_data_clear()
for p in pb:p.matrix_basis=Matrix.Identity(4)
for o in list(sc.objects):
    if o.name.startswith(('Relaxed hand','Studio floor')):o.hide_render=True;o.hide_set(True)
sc.frame_start=1;sc.frame_end=192
sc.render.fps=24
sc.timeline_markers.clear()
for f,n in [(1,'Feed'),(31,'Wake'),(57,'Reach'),(82,'Contact'),(113,'Turn'),(143,'Two hands'),(170,'Got it')]:sc.timeline_markers.new(n,frame=f)
tau=2*pi
def col(name):
    global group
    group=bpy.data.collections.new(name)
    sc.collection.children.link(group)
    return group
def attach(o):
    for c in list(o.users_collection): c.objects.unlink(o)
    group.objects.link(o)
    return o
# Snapshot from apps/hybrid-expo/theme/tokens.ts — sRGB hex values
theme={
    "primary": "118AB2",
    "primaryDim": "FFD166",
    "backgroundDark": "073B4C",
    "walletCore": "031F2C",
    "ground": "063343",
    "surface": "083D50",
    "lift": "0A4A60",
    "borderMuted": "185A70",
    "bone": "F5FAFC",
    "textDim": "9CB8C2",
    "textFaint": "6B95A1",
    "viridian": "06D6A0",
    "vermillion": "EF476F",
    "positive": "06D6A0",
    "live": "EF476F",
    "accent": "FFD166"
}
for name,code in theme.items(): sc['tokens.colors.'+name]='#'+code
def mixcolor(a,b,f):
    return ''.join('%02x'%round((1-f)*int(a[i:i+2],16)+f*int(b[i:i+2],16)) for i in (0,2,4))
def rgb(h):
    def linear(x):return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
    return tuple(linear(int(h[i:i+2],16)/255) for i in (0,2,4))+(1,)
def mat(name,h,rough=.56,fuzz=0,bump=0,metal=0):
    m=bpy.data.materials.new(name)
    m.diffuse_color=rgb(h)
    m.use_nodes=True
    t=m.node_tree
    b=t.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value=rgb(h)
    b.inputs['Roughness'].default_value=rough
    b.inputs['Metallic'].default_value=metal
    b.inputs['Specular IOR Level'].default_value=.125 if fuzz else .20
    if fuzz:
        b.inputs['Sheen Weight'].default_value=fuzz
        b.inputs['Sheen Tint'].default_value=rgb('72b9c4')
    if bump:
        coords=t.nodes.new('ShaderNodeTexCoord');coords.location=(-850,-370)
        noise=t.nodes.new('ShaderNodeTexNoise');noise.location=(-620,-320)
        noise.inputs['Scale'].default_value=47 if fuzz else 37
        noise.inputs['Detail'].default_value=2
        t.links.new(coords.outputs['Object'],noise.inputs['Vector'])
        n=t.nodes.new('ShaderNodeBump');n.location=(-300,-310)
        n.inputs['Strength'].default_value=bump
        n.inputs['Distance'].default_value=.021
        t.links.new(noise.outputs['Fac'],n.inputs['Height'])
        t.links.new(n.outputs['Normal'],b.inputs['Normal'])
    return m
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
def textured(name,path,level):
    m=mat(name,'111111')
    t=m.node_tree;t.nodes.clear()
    img=t.nodes.new('ShaderNodeTexImage');img.image=bpy.data.images.load(str(Path(path).resolve()))
    img.image.pack();img.location=(-410,0)
    em=t.nodes.new('ShaderNodeEmission');em.inputs['Strength'].default_value=level
    out=t.nodes.new('ShaderNodeOutputMaterial');out.location=(210,0)
    t.links.new(img.outputs['Color'],em.inputs['Color']);t.links.new(em.outputs[0],out.inputs[0])
    return m
def rounded(name,w,h,d,r,loc,m,edge=.0):
    pts=[]
    for j in range(4):
        a=pi/2*j
        cx=(w/2-r)*(1 if j==0 or j==3 else -1);cz=(h/2-r)*(1 if j<2 else -1)
        for i in range(12):
            t=a+i*pi/22;pts.append((cx+r*cos(t),cz+r*sin(t)))
    n=len(pts)
    vs=[(x,y,z) for y in [-d/2,d/2] for x,z in pts]
    fs=[tuple(range(n)),tuple(reversed(range(n,2*n)))]+[(i,i+n,(i+1)%n+n,(i+1)%n) for i in range(n)]
    o=mesh(name,vs,fs,m);o.location=loc
    for p in o.data.polygons[:2]:p.use_smooth=False
    if edge:
        b=o.modifiers.new('Chamfer','BEVEL');b.width=edge;b.segments=4
        b.limit_method='ANGLE';b.harden_normals=True
        o.modifiers.new('Flat glass','WEIGHTED_NORMAL')
    else:
        uv=o.data.uv_layers.new()
        for loop in o.data.loops:
            x,y,z=vs[loop.vertex_index];uv.data[loop.index].uv=(x/w+.5,z/h+.5)
    return o
col('10   /   Seeker • mock handset')
phone=empty('Seeker | hero prop')
metal=mat('Moonlit titanium','768996',.31,metal=.78)
edge=mat('Bright chamfer','d4deea',.22,metal=.82)
glass=mat('Bezel','080f15',.24)
case=mat('Graphite satin','1b2e3d',.34,metal=.4)
lens=mat('Optics','081428',.095,metal=.65)
shine=mat('Lens tint','395e81',.125,metal=.77)
display=textured('MyBoon • Feed preview',studio / project["seeker"]["screenSource"],1.22)
w=1.254;h=2.64
rounded('Chassis',w,h,.149,.178,(0,0,0),metal,.025)
rounded('Front lip',w-.022,h-.02,.04,.174,(0,-.068,0),glass,.012)
rounded('MyBoon Feed',w-.087,h-.103,.005,.144,(0,-.09,0),display)
rounded('Back plate',w-.023,h-.024,.029,.169,(0,.071,0),case,.011)
ball('Front glass camera',(0,-.094,1.208),(.027,.005,.027),glass)
ball('Selfie lens',(0,-.099,1.208),(.011,.003,.011),lens)
for z,lenz in [(.345,.379),(-.062,.227)]:
    rounded('Side key',.027,lenz,.064,.012,(.628,0,z),edge,.006)
for z in [.487,-.19]:
    rounded('Antenna band',w+.001,.018,.116,.002,(0,0,z),case,.001)
def disc(name,x,y,z,r,d,m):
    bpy.ops.mesh.primitive_cylinder_add(vertices=56,radius=r,depth=d,location=(x,y,z),rotation=(pi/2,0,0))
    o=finish(bpy.context.object,name,m)
    b=o.modifiers.new('Rounded edge','BEVEL');b.width=min(.007,d*.25);b.segments=3
    o.modifiers.new('Lens normals','WEIGHTED_NORMAL')
    return o
rounded('Camera bar',.353,.713,.039,.173,(.38,.099,.889),glass,.013)
for z in [1.062,.718]:
    for y,r,m in [(.127,.153,metal),(.143,.141,glass),(.153,.086,case),(.164,.077,lens),(.171,.048,shine),(.176,.034,glass)]:
        disc('Lens ring',.38,y,z,r,.016,m)
    ball('Reflection',(.414,.189,z+.043),(.013,.005,.012),edge)
disc('Flash',.094,.093,1.06,.052,.017,edge)
disc('Sensor',.096,.095,.906,.029,.018,glass)
for i,color in enumerate(['31e3bd','5d9ded','9760fc']):
    m=mat('Solana inlay',color,.36,metal=.14)
    f=(1 if i==1 else -1)*.067;z=.09+(1-i)*.105
    vs=[(x+f*k,.088,z+k*.071) for x,k in [(-.179,-.5),(-.179,.5),(.179,.5),(.179,-.5)]]
    mesh('Solana • mark',vs,[(0,1,2,3)],m)
for o in list(group.objects):
    if o!=phone:o.parent=phone
col('11   /   Dawn • bedroom set')
city=textured('Morning view',studio / project["environment"]["backdrop"],.59)
backdrop=rounded('Illustrated sunrise',32,16,.05,.002,(-3.53,5.45,3.345),city)
backdrop.visible_shadow=False
backdrop.visible_diffuse=False;backdrop.visible_glossy=False
backdrop.visible_transmission=False
cover=mat('Blanket • indigo','06384f',.82,.21,.36)
trim=mat('Quilting • petrol','0b5570',.76,.13,.3)
pillow=mat('Pillow • oatmeal','ffdf9b',.826,.17,.28)
def spread(x,y):
    return (x,y,2.308+.14*cos(3.31*x+y)+.128*sin(1.5*x-2*y)+.11*sin(4.1*y-1.2*x)+.056*cos(6.1*x+3*y)+.057*cos(8.8*y-3.9*x)+.29*exp(-((y+2.48)/.42)**2))
n=106
bed=[spread(-7+i*14/(n-1),-6+7*j/60) for j in range(61) for i in range(n)]
mesh('Quilt',bed,[(i,i+1,i+1+n,i+n) for i in range(len(bed)-n) if i%n<n-1],cover,1)
for y in [-2.33,-2.38,-3.73,-3.78]:
    line('Stitched binding',[spread(-6+i*.12,y) for i in range(101)],trim,.013)
for s in [-1,1]:
    cushion=rounded('Pillow',3.68,2.39,1.16,.51,(2.06*s,1.6,2.98),pillow,.46)
    cushion.rotation_euler=(radians(-12),radians(-s*14),radians(s*19))

# Grip geometry is authored against the two local rails. The neutral hands stay in the file.
skin=bpy.data.materials['01  •  Spring green']
def ease(t):
    t=min(1,max(0,t));return (3-2*t)*t*t
def mix(a,b,t):return a+(b-a)*t
def quat(x,y,z):return Euler([radians(i) for i in (x,y,z)],'XYZ').to_quaternion()
def side(s):return '.L' if s>0 else '.R'
grips={};shapes={}
def wrist(s):return Vector((-s*.934,.136,-.695))
for s in [1,-1]:
    col('12   /   Contact pose '+side(s))
    g=grips[s]=empty('Grip'+side(s))
    shapes[s]=[]
    pivot=wrist(s)
    def pt(x,y,z):return Vector((-s*x,y,z))-pivot
    ball('Grip • palm',pt(.831,.13,-.471),(.241,.249,.38),skin,(.13,-s*.21,.02))
    ball('Grip • heel',pt(.895,.137,-.604),(.25,.258,.251),skin)
    def digit(name,pts,radii,opening):
        def vertices(t):
            rows=[]
            path=[pt(*xyz)+Vector(offset)*t for xyz,offset in zip(pts,opening)]
            for j,(p,r) in enumerate(zip(path,radii)):
                tan=(path[min(j+1,len(path)-1)]-path[max(0,j-1)]).normalized()
                a=tan.cross(Vector((0,0,1))).normalized()
                b=tan.cross(a).normalized()
                rows.append([p+(a*cos(th)+b*sin(th))*r for th in sample(16)])
            return rows
        o=loft(name,vertices(0),skin,2)
        o.shape_key_add(name='Grip')
        k=o.shape_key_add(name='Release')
        for v,co in zip(k.data,[co for row in vertices(1) for co in row]):v.co=co
        shapes[s].append(k)
    for j in range(3):
        z=-.17-.21*j
        tip=.281+.047*(j-1)**2+.04*j
        digit('Grip • finger '+str(j+1),
          [(.887,.139,z-.095),(.77,.207,z-.02),(.599,.232,z+.019),(.488,.209,z+.03),
           (tip+.052,.195,z+.025),(tip,.194,z+.02),(tip-.029,.194,z+.02)],
          [.104,.141,.129,.119,.115,.088,.029],
          [(0,0,0),(0,.013,0),(-s*.036,.083,.026),(-s*.093,.124,.05),
           (-s*.124,.18,.092),(-s*.142,.19,.1),(-s*.15,.193,.114)])
    digit('Grip • thumb',[(.927,.119,-.515),(.865,-.036,-.47),(.775,-.15,-.396),(.691,-.245,-.29),
         (.55,-.262,-.22),(.47,-.233,-.194),(.428,-.234,-.187),(.404,-.234,-.191)],
         [.126,.185,.17,.154,.15,.139,.096,.044],
         [(0,0,0),(0,0,0),(0,-.02,0),(-s*.061,-.061,0),(-s*.103,-.11,.026),(-s*.129,-.115,.044),(-s*.14,-.122,.046),(-s*.142,-.12,.06)])
    if s==-1:
        obj=next(ob for ob in group.objects if ob.name.startswith('Grip • thumb'))
        swipe=obj.shape_key_add(name='Swipe',from_mix=False)
        for i,v in enumerate(swipe.data):
            t=ease((i//16)/6)
            v.co+=Vector((-.14,.009,.321))*t
    ball('Wrist bridge',(.02*s,.036*s,-.062),(.265,.24,.278),skin)
    for o in list(group.objects):
        if o!=g:o.parent=g
# Local, bone-relative animation. Arm rotations are solved to the moving grip on each frame.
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

position('Spine',[(1,0,0,-.106),(24,0,0,-.025),(41,0,0,-.087),(62,0,0,.025),(84,0,-.087,.099),(105,0,-.05,.036),(132,0,0,.019),(160,0,0,-.033),(181,0,0,.027),(192,0,0,.008)])
motion('Chest',[(1,6,-4,0),(26,4,-4,1),(51,3,-2,1),(71,5,3,1),(86,6,3,0),(113,0,2,2),(144,1,0,2),(170,3,-1,1),(192,1,0,1)])
motion('Head',[(1,10,-9,2),(29,11,-10,0),(40,9,-8,6),(52,2,-5,17),(60,3,-3,21),(78,2,1,26),(91,3,1,25),(103,-3,0,22),(119,-1,0,14),(139,7,-3,5),(161,9,-5,6),(177,2,-2,4),(192,5,-4,4)])
motion('Cowl',[(1,2,-3,0),(44,1,-2,0),(85,0,2,0),(120,1,1,0),(168,1,-2,0)])
for s in [-1,1]:
    e=side(s)
    motion('Cord'+e,[(1,0,0,0),(35,0,1,0),(61,-1,-4,0),(85,0,3,0),(106,-3,-4,0),(138,-1,2,0),(179,0,0,0)])
    track('Eye'+e,[(1,0),(29+s*2,0),(40+s*2,.38),(51,.76),(55,.74),(58,.09),(62,.93),(79,.859),(98,.92),(113,.8),(127,.62),(133,.1),(137,.68),(157,.68),(169,.89),(177,1),(192,.695)])
    track('Brow'+e,[(1,-.52),(29,-.55),(50,.23+s*.43),(59,-.07),(72,.425),(95,.38),(120,.285),(145,-.173),(161,.06),(176,.83),(192,.23+s*.28)])
track('Smile',[(1,-.13),(39,-.171),(66,.03),(96,.05),(113,.14),(143,-.08),(164,.28),(186,1),(192,1)])
track('Yawn',[(1,0),(46,0),(59,.23),(70,.045),(77,0),(192,0)])
position('Look',[(1,0,0,-.079),(34,.102,0,-.079),(47,.192,0,-.084),(63,.159,0,-.064),(85,.115,0,-.051),(99,.085,0,.025),(113,.04,0,.01),(139,.002,0,-.192),(151,-.004,0,-.129),(159,.01,0,-.158),(164,.021,0,-.185),(169,.001,0,-.104),(182,.005,0,-.124),(192,.01,0,-.121)])
rig.animation_data.action.name='Boon • Reach and read'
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
# Roll the cuffs back slightly to expose the wrist at contact.
for o in list(sc.objects):
    if o.name.startswith('Cuff  '):
        for v in o.data.vertices:
            v.co.z+=.115;v.co.y+=.036
    if o.name.startswith('Bound edge.00') and int(o.name[-1])>1:
        for spline in o.data.splines:
            for v in spline.bezier_points:
                v.co.z+=.115;v.co.y+=.036
maxerr=0
panel=bpy.data.lights.new('Screen bounce','AREA')
panel.shape='DISK';panel.size=1.28;panel.color=(.36,1,.835)
shine=bpy.data.objects.new('Reading light',panel)
phone.users_collection[0].objects.link(shine)
shine.visible_glossy=False;shine.parent=phone;shine.location=(0,-.146,.39)
shine.rotation_euler=(radians(-121),0,0)
for f in range(1,193):
    sc.frame_set(f)
    def step(a,b):return ease((f-a)/(b-a))
    rise=step(83,105);flip=step(90,132);pull=step(96,143)
    lift=step(159,176)-step(177,194)
    swipePulse=step(150,161)-step(161,169)
    p=Vector((1.618-.448*rise-.923*pull,-2.676-.105*rise+.913*pull,4.743+.293*rise-1.349*pull-.222*step(146,185)+.061*lift+.043*swipePulse))
    q=quat(-2.2-13*flip+1.7*lift,3.3-10*rise+5*pull,-16.8-170*flip-3*lift)
    keys(phone,p,q,f)
    panel.energy=step(112,142)*(5+8*swipePulse+3*lift)
    panel.keyframe_insert('energy',frame=f)
    swipe.value=step(150,161)-step(162,174)
    swipe.keyframe_insert('value',frame=f)
    for s in [1,-1]:
        if s==1:
            reach=step(50,82);lock=step(73,84)
            dest=p+q@wrist(s)
            at=Vector((1.72,-.49,1.715)).lerp(dest,reach)
            at+=Vector((-.461,-.51,.239))*sin(reach*pi)
            turn=quat(121,-8,-13).slerp(q,reach) if reach<1 else q
        else:
            reach=step(104,145);lock=step(137,149)
            dest=p+q@wrist(s)
            at=Vector((-1.729,-.57,1.725)).lerp(dest,reach)
            at+=Vector((-.41,-.723,.352))*sin(reach*pi)
            turn=quat(-124,3,-184).slerp(q,reach) if reach<1 else q
        keys(grips[s],at,turn,f)
        for k in shapes[s]:
            k.value=1-lock
            k.keyframe_insert('value',frame=f)
        anchor=at+Vector((s*.022,.188,-.066))*reach
        err=solve(s,anchor,f);maxerr=max(maxerr,err)
        if err>.001:print('Reach',f,s,round(err,3))
print('Maximum reach error',maxerr)

cam.name='Focus • phone to Boon'
cam.data.type='PERSP'
cam.data.dof.use_dof=True
cam.data.dof.focus_object=None
cam.data.dof.aperture_blades=8
for f,cx,cy,cz,tx,tz,lens,focus,stop in [(1,-1.63,-8.198,5.038,.884,4.71,43,6.416,.068),
(27,-1.637,-8.11,5.03,.874,4.71,43,6.339,.052),
(53,-1.74,-8.26,5.183,.804,4.669,43,6.984,.267),
(78,-1.854,-8.475,5.286,.759,4.593,43,6.613,.43),
(99,-2.06,-8.701,5.244,.487,4.605,43,6.826,.382),
(128,-2.856,-8.616,5.379,.09,4.59,45,7.346,.388),
(155,-3.372,-8.291,5.401,.082,4.672,47,7.543,.431),
(192,-3.603,-8.005,5.474,.049,4.708,48,7.37,.414)]:
    cam.location=(cx,cy,cz);cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens=lens;forward=cam.rotation_euler.to_quaternion()@Vector((0,0,-1))
    actual=(Vector((1.59,-2.762,4.746))-cam.location).dot(forward)
    cam.data.dof.focus_distance=actual if f<=27 else focus;cam.data.dof.aperture_fstop=stop
    for path in ['location','rotation_euler']:cam.keyframe_insert(path,frame=f)
    for path in ['lens','dof.focus_distance','dof.aperture_fstop']:cam.data.keyframe_insert(path,frame=f)
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='OPTIX';prefs.refresh_devices()
for d in prefs.devices:d.use=d.type=='OPTIX'
sc.cycles.device='GPU' if any(d.use for d in prefs.devices) else 'CPU'
sc.cycles.samples=12
sc.render.use_persistent_data=True
sc.render.resolution_x=640;sc.render.resolution_y=580
sc.render.resolution_percentage=100
sc.frame_set(1)
if mode=='draft':
    for f in [1,42,55,59,63,69,75,88,109,114,121,126,131,149,161,184]:
        sc.frame_set(f)
        sc.render.filepath=str(output/('pose%d.png'%f))
        bpy.ops.render.render(write_still=True)
elif mode=='final':
    sc.render.resolution_x=960;sc.render.resolution_y=870
    sc.cycles.samples=20
    sc['Design']='Boon • Seeker pickup 01'
    sc['Timeline']='1–192 at 24 fps. Focus, reach, turn, read.'
    note=bpy.data.texts.new('02 • The handoff')
    note.write("""Play frames 1–192 at 24 fps from the active camera.
The original neutral hands are hidden for this shot. The contact hands use
shape keys for the fingers, with the wrist transforms and arm poses baked
from shot.py. The first wrist locks at 82, the other at 145. The front of
the Seeker turns away from the viewer. The screen uses a packed Feed still.
To change the phone path and recalculate arm motion, adjust shot.py and
run it on the unmodified Boon Rig 01, then save as a separate shot.""")
    sc.render.filepath='//Seeker/shot-'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(output/'Seeker-grab.blend'),compress=True)
