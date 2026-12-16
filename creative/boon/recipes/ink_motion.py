"""Boon • Ink in motion. Build on a separate copy of Seeker-grab.blend, Blender 5.2."""
import bpy, math
from pathlib import Path
from mathutils import Vector, Euler
from math import radians,sqrt,sin,cos
sc=bpy.context.scene
sc.name="Boon • Morning ink"
cam=sc.camera
rig=next(o for o in sc.objects if o.type=='ARMATURE')
arm=rig.data;pb=rig.pose.bones
f=184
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

from math import pi,exp
sc.name='Boon • Ink in motion'
sc.frame_start=1;sc.frame_end=192
sc.render.fps=24
for o in list(sc.objects):
    if o.name.startswith(('Lid crease','Quilt','Pillow','Illustrated sunrise','Stitched binding')):o.hide_render=True;o.hide_set(True)
    if o.type=='LIGHT':o.hide_render=True
# Set up the sleepy tilt, a double take and the reading pose. Wrist keys stay intact.
motion('Head',[(1,10,12,0,0,.014,-.025),(29,11,14,1,0,.014,-.041),(40,9,9,4,0,0,-.038),(52,2,2,12,0,0,0),(60,2,-2,15),(78,2,-2,18),(91,3,-2,18),(103,-3,-1,16),(119,-1,0,10),(139,7,-2,-2),(161,9,-4,-3),(177,1,-2,-7),(192,4,-4,-4)])
# Aim the pupils at the display as it settles into Boon's hands.
def position(name,keys):
    motion(name,[(f,0,0,0,*v) for f,*v in keys])


position('Look',[(1,0,0,-.079),(34,.092,0,-.079),(47,.163,0,-.084),(63,.138,0,-.064),(85,.118,0,-.051),(99,.098,0,.025),(109,.094,0,.006),(119,.08,0,-.039),(139,.045,0,-.165),(151,.074,0,-.141),(164,.016,0,-.177),(169,.091,0,-.135),(182,.056,0,-.148),(192,.065,0,-.162)])
cam.animation_data_clear();cam.data.animation_data_clear()
cam.data.type='PERSP';cam.data.dof.use_dof=False
cam.data.lens=42;cam.data.sensor_width=36;cam.data.sensor_fit='HORIZONTAL'
for n,x,y,z,tx,tz in [(1,-3.92,-9.58,5.39,.962,4.622),(30,-3.875,-9.37,5.37,.942,4.632),(57,-3.524,-9.12,5.36,.807,4.612),(85,-3.164,-9.007,5.312,.777,4.585),(106,-3.461,-9.078,5.29,.543,4.57),(133,-4.228,-8.63,5.504,.313,4.514),(161,-4.628,-8.318,5.502,.194,4.603),(192,-4.881,-7.943,5.445,.144,4.661)]:
    cam.location=(x,y,z)
    cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler()
    for path in ['location','rotation_euler']:cam.keyframe_insert(path,frame=n)
left,right=.368,.998
width=(right-left)*1100; height=550
sc.render.resolution_x=1260;sc.render.resolution_y=1000
sc.render.resolution_percentage=100
sc.render.use_freestyle=False
sc.view_settings.view_transform='Standard'
sc.view_settings.look='None'
sc.view_settings.exposure=0;sc.view_settings.gamma=1
sc.render.image_settings.file_format='PNG'
sc.render.image_settings.color_mode='RGB'
sc.render.film_transparent=False
sc.cycles.samples=9;sc.cycles.use_denoising=False
sc.cycles.max_bounces=0
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='OPTIX';prefs.refresh_devices()
for d in prefs.devices:d.use=d.type=='OPTIX'
sc.cycles.device='GPU' if any(d.use for d in prefs.devices) else 'CPU'
# A camera-facing set with a split quilt. Both parts share the original illustration.
room=bpy.data.materials['Morning view']
room.node_tree.nodes.get('Emission').inputs[1].default_value=1
def plate(name,path,d):
    a=bpy.data.meshes.new(name)
    unit=d*36/42/width
    co=[((x*1100-(left+right)*550)*unit,(.5-y)*550*unit,-d) for x,y in path]
    a.from_pydata(co,[],[tuple(reversed(range(len(path))))]);a.update()
    uv=a.uv_layers.new()
    for l in a.loops:
        x,y=path[l.vertex_index]
        uv.data[l.index].uv=(x,1-y)
    a.materials.append(room)
    o=bpy.data.objects.new(name,a);sc.collection.objects.link(o);o.parent=cam
plate('Window and bedding',[(0,0),(1,0),(1,1),(0,1)],42)
plate('Duvet • front',[(x/100,y/100) for x,y in [(0,86),(5,83.7),(10,84.5),(14.5,86.6),(20,83.5),(27,80),(31,80.4),(39,85.5),(45,84.5),(49,85.2),(54,88),(58,85),(63,83.6),(67,84.4),(72,86),(76,88.7),(82,85.1),(86,85.1),(94,80.4),(100,80.6),(100,100),(0,100)]],2.5)
def rgb(h):
    def linear(x):return x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4
    return tuple(linear(int(h[i:i+2],16)/255) for i in (0,2,4))+(1,)


sc.render.use_persistent_data=True
sc.cycles.use_animated_seed=False
sc.cycles.use_adaptive_sampling=False
sc.cycles.seed=11
sc.render.filter_size=1.38
sc.render.image_settings.compression=20
# A very slight change in the framing of the window. The quilt remains in front.
for o in [bpy.data.objects['Window and bedding'],bpy.data.objects['Duvet • front']]:
    for n,mag in [(1,1.002),(44,1.013),(90,1.024),(144,1.048),(192,1.071)]:
        o.scale=(mag,mag,1);o.keyframe_insert('scale',frame=n)

# Vary the printed creases along each sleeve ring in the resting mesh.
# The values are interpolated through the armature and subdivision with the cloth itself.
def bell(v):return exp(-v*v)
for o in sc.objects:
    if not o.name.startswith(('Sleeve  ','Hood  ')):continue
    m=o.data
    inkval=m.attributes.new('Brushwork','FLOAT','POINT')
    if o.name.startswith('Sleeve'):
        side=1 if m.vertices[0].co.x>0 else -1
        for v in m.vertices:
            row,col=divmod(v.index,68)
            a=col*2*pi/68*side
            a=(a+pi)%(2*pi)-pi
            z=1.71+2.42*row/65
            marks=[]
            for mid,span,level,slant,arc,radius in [
              (.25,1.02,2.009,.145,.048,.062),(.61,.88,2.261,-.105,.073,.071),
              (.26,1.37,2.473,.144,-.064,.068),(.62,1.02,2.723,.061,-.102,.085),
              (.37,.94,2.975,-.097,-.126,.077),(.85,.68,3.183,.012,-.099,.047),
              (.59,1.04,3.398,-.086,-.148,.068)]:
                t=(a-mid)/span
                marks.append( .89*bell((z-level-t*slant-t*t*arc)/radius)*bell(t*1.15))
            inkval.data[v.index].value=max(marks)
    else:
        for v in m.vertices:
            j,i=divmod(v.index,96)
            a=i*2*pi/96
            inkval.data[v.index].value=max(1.025*bell((j-6.58-.68*sin(a*4))/.96),.87*bell((j-3.3-.58*cos(6*a))/.78)*bell((sin(a)+.45)/.47),.94*bell((j-10.7-.9*cos(a*5))/.8)*bell((sin(a)+.7)/.35))

# Ink in camera space, pigments in world space. Keep the print pitch square.
def plug(s,v):
    if hasattr(v,'node'):t.links.new(v,s)
    else:s.default_value=rgb(v) if type(v)==str else v
def node(typ,label='',**opts):
    n=t.nodes.new(typ)
    n.label=label
    for k,v in opts.items():setattr(n,k,v)
    return n
def calc(op,a,b=0,c=0):
    n=node('ShaderNodeMath',operation=op)
    for i,v in enumerate([a,b,c]):plug(n.inputs[i],v)
    return n.outputs[0]
def plus(a,b):return calc('ADD',a,b)
def times(a,b):return calc('MULTIPLY',a,b)
def diff(a,b):return calc('SUBTRACT',a,b)
def remap(a,lo,hi,v1=0,v2=1):
    n=node('ShaderNodeMapRange')
    for i,v in enumerate([a,lo,hi,v1,v2]):plug(n.inputs[i],v)
    return n.outputs[0]
def blend(a,b,f,mode='MIX',title=''):
    n=node('ShaderNodeMixRGB',title,blend_type=mode)
    for i,v in enumerate([f,a,b]):plug(n.inputs[i],v)
    return n.outputs[0]
def dot(a,vec):
    n=node('ShaderNodeVectorMath',operation='DOT_PRODUCT')
    plug(n.inputs[0],a);plug(n.inputs[1],vec)
    return n.outputs[1]
def noise(pos,scale,detail=1):
    n=node('ShaderNodeTexNoise','Fibres')
    plug(n.inputs[0],pos);n.inputs['Scale'].default_value=scale;n.inputs['Detail'].default_value=detail
    return n.outputs[0]
def arrange(graph):
    # Space linked nodes by distance to output.
    stack=[(n,0) for n in graph.nodes if n.type in ('OUTPUT_MATERIAL','GROUP_OUTPUT')]
    depth={}
    while stack:
        n,j=stack.pop()
        if depth.get(n,-1)>=j:continue
        depth[n]=j
        for i in n.inputs:
            for l in i.links:stack.append((l.from_node,j+1))
    rows={}
    for n,j in depth.items():
        n.location=(-j*227,rows.get(j,0))
        n.hide=n.type in ('MATH','VECT_MATH','MAP_RANGE','MIX_RGB') and not n.label
        rows[j]=n.location.y-(85 if n.hide else 510)
common=t=bpy.data.node_groups.new('01 • Ink, paper and morning light','ShaderNodeTree')
for label in ['Key','Halo','Dot','Tooth','Fleck','Face','Edge','Shadow','Height']:
    t.interface.new_socket(name=label,in_out='OUTPUT',socket_type='NodeSocketFloat')
out=node('NodeGroupOutput')
coord=node('ShaderNodeTexCoord')
geo=node('ShaderNodeNewGeometry')
normal=geo.outputs['Normal']
# Pin the paper grain to the sheet instead of sampling a new texture every frame.
paper=node('ShaderNodeVectorMath','Print scale',operation='MULTIPLY')
plug(paper.inputs[0],coord.outputs['Window']);plug(paper.inputs[1],(8.92,7.08,0))
pos=paper.outputs[0]
key=dot(normal,(.36,-.824,.41))
rim=dot(normal,(.728,-.566,.4))
face=dot(normal,geo.outputs['Incoming'])
tooth=noise(pos,77,.6)
fleck=noise(pos,38,1.5)
fib=plus(times(diff(tooth,.5),.32),times(diff(fleck,.5),.19))
g=plus(key,fib)
pitch=808
u=dot(coord.outputs['Window'],(width/550,1.,0))
v=dot(coord.outputs['Window'],(width/550,-1.,0))
a=plus(times(u,pitch),times(fib,2.35))
b=plus(times(v,pitch),times(fib,2.35))
dots=plus(times(plus(calc('SINE',a),calc('SINE',b)),.25),.5)
h=node('ShaderNodeSeparateXYZ');plug(h.inputs[0],coord.outputs['Generated'])
for i,val in enumerate([g,plus(rim,fib),dots,tooth,fleck,face,remap(plus(face,fib),.117,.189,1,0),remap(g,-.45,.18,1,0),h.outputs[2]]):plug(out.inputs[i],val)
arrange(t)
ink='021d2b'
def printmat(m,kind):
    global t
    t=m.node_tree
    if kind=='eye':
        out=next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL')
        col=t.nodes['Mix (Legacy).001'].outputs[0]
        t.nodes['Mix (Legacy)'].inputs[1].default_value=rgb('fff1c7')
        t.nodes['Mix (Legacy)'].inputs[2].default_value=rgb(ink)
        t.nodes.remove(t.nodes['Principled BSDF'])
    else:
        t.nodes.clear();out=node('ShaderNodeOutputMaterial')
    screen=node('ShaderNodeGroup',node_tree=common)
    k,r,d,z,w,f,e,sh,h=screen.outputs
    if kind in ("shell","brass"):k=plus(k,.54 if kind=='shell' else .28)
    def band(a,b):return remap(k,a,b)
    def tone(a,b,c):return blend(a,b,remap(diff(c,d),-.055,.055))
    def gold(a,b,c):return blend(a,b,remap(r,c,c+.05),title='Warm rim')
    def textile(a,b,c,dark,bright):
        field=blend(a,b,band(-.185,-.115))
        field=blend(field,c,band(.31,.40))
        field=tone(field,dark,remap(k,-.63,.08,.76,0))
        field=tone(field,bright,remap(k,.56,.86,0,.48))
        return field
    if kind=='coat':
        col=textile('053b50','064d68','067798',ink,'55c7c7')
        col=blend(col,ink,remap(k,-.72,-.66,1,0))
        col=gold(col,'ffdc7b',.87)
        col=blend(col,ink,e)
        accent=node('ShaderNodeAttribute','Moving folds',attribute_name='Brushwork')
        col=blend(col,ink,remap(accent.outputs['Fac'],.39,.56),title='Sleeve folds')
    elif kind=='cuff':
        col=textile('032b42','064961','086e89',ink,'1c90ac')
        col=blend(gold(col,'ffdf85',.925),ink,e)
    elif kind=='head':
        # Broad green forehead, warm bottom of muzzle, and a fine wash through the temple.
        honey=remap(plus(h,times(diff(w,.5),.08)),.18,.39,1,0)
        col=blend('a1ca80','bbe19a',band(-.45,.52))
        col=blend(col,'ffdc75',honey)
        col=tone(col,'488871',remap(k,-.64,.014,.51,0))
        col=gold(col,'ffcf5a',.834)
        col=gold(col,'ffe58f',.951)
        col=blend(col,ink,remap(f,.158,.22,1,0))
    elif kind in ['skin','shell']:
        col=textile('40806a','8fc27e','c6e497','164c52','ecf3a0') if kind=='skin' else textile('285b52','538659','86b66a','092e36','c4da70')
        col=blend(gold(col,'ffd166',.84),ink,e)
        if kind=='skin':col=blend(col,ink,remap(f,.11,.27,1,0))
    elif kind=='cord':
        col=blend('b68250','ffe4a4',band(-.59,-.54))
        col=blend(col,'fff3c4',band(.16,.21))
    elif kind=='brass':
        col=textile('89572d','f4aa38','ffdb71','522e23','ffe4ac')
    elif kind=='mark':col='0a594e'
    elif kind=='case':
        col=blend('062636','10425a',band(.22,.3))
        col=gold(col,'57b2bb',.81)
    elif kind=='alloy':
        col=blend('214958','8bb5aa',band(.28,.4))
        col=gold(col,'ffe897',.68)
    elif kind=='solid':col=ink
    elif kind=='eye':pass
    else:col=kind
    # Two scales of broken colour in the ink.
    col=blend(col,ink,remap(z,.41,.81,0,.4),'MIX','Dry brush')
    col=blend(col,'fff0bc',remap(w,.61,.86,0,.13),'MIX','Paper showing through')
    em=node('ShaderNodeEmission','Printed colour')
    plug(em.inputs[0],col);plug(out.inputs['Surface'],em.outputs[0])
    arrange(t)
for m in list(bpy.data.materials):
    name=m.name
    for prefix,kind in [('01  ','skin'),('02  ','head'),('Animated eyes','eye'),('Cheek','mark'),('Cord  ','cord'),('Cuffs','cuff'),('Eyelets','brass'),('Hoodie','coat'),('Inner hood','cuff'),('Rim  ','brass'),('Shell  ','shell'),('Shell channels','shell'),('Soft ink','solid'),('Temple','mark'),('Bezel','solid'),('Optics','solid'),('Bright chamfer','fff0ba'),('Graphite','case'),('Lens tint','146897'),('Moonlit','alloy'),('Solana inlay','39e5be'),('Yawn • coral','e96277'),('Yawn • velvet','231e32')]:
        if name.startswith(prefix):
            printmat(m,kind)
            break

# Outline depth discontinuities in the actual camera image. The quilt is protected.
bpy.context.view_layer.use_pass_z=True
sc.render.use_compositing=True
comp=sc.compositing_node_group=bpy.data.node_groups.new('Press • depth ink','CompositorNodeTree')
comp.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
t=comp
layer=node('CompositorNodeRLayers')
z=layer.outputs['Depth']
def spread(img,n):
    b=node('CompositorNodeDilateErode','Contour radius')
    plug(b.inputs[0],img);plug(b.inputs[1],n)
    return b.outputs[0]
def soft(img,r):
    b=node('CompositorNodeBlur','Nib softness')
    plug(b.inputs[0],img);plug(b.inputs[1],(r,r))
    return b.outputs[0]
def clip(img):return calc('MINIMUM',calc('MAXIMUM',img,0),1)
def tint(a,b,fac):
    n=node('ShaderNodeMix','Petrol ink',data_type='RGBA')
    plug(n.inputs[0],fac);plug(n.inputs[6],a);plug(n.inputs[7],b)
    return n.outputs[2]
depth=calc('MAXIMUM',z,4)
edge=clip(times(diff(diff(spread(depth,1),spread(depth,-1)),.08),13))
lines=times(spread(edge,1),calc('GREATER_THAN',z,3))
output=node('NodeGroupOutput')
plug(output.inputs[0],tint(layer.outputs['Image'],'021d2b',soft(lines,1.45)))
arrange(t)

import sys
sc['Design']='Boon • Ink in motion'
sc['Timeline']='Frames 1–192. Wake, reach, turn and read.'
text=bpy.data.texts.new('03 • Ink in motion')
text.write("""Render from the active camera with compositing enabled. The camera
follows the Seeker. Its screen uses a packed sample of the MyBoon Feed.
Sleeve and collar marks live in the Brushwork mesh attributes.
The ink group uses a common paper grid for dots and flecks.
The compositor traces occlusion edges from camera depth.
The environment uses the packed sunrise illustration split at the quilt.
The contact hands and the action are from the Seeker pickup study.""")
sc.frame_set(1)
out=Path(__file__).resolve().parent.parent/'out'
out.mkdir(parents=True,exist_ok=True)
draft=[]
if draft:
    sc.render.resolution_percentage=68;sc.cycles.samples=4
    for n in draft:
        sc.frame_set(n)
        sc.render.filepath=str(out/('test%03d.png'%n));bpy.ops.render.render(write_still=True)
else:
    sc.render.filepath='//Ink/Frame-'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Boon-ink-motion.blend'),compress=True)
