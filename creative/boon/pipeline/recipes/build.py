"""Boon | character study 02. Blender 5.2 LTS, no add-ons or external textures.
Run with Blender --background --factory-startup --python build.py -- final
Coordinates: +Z up, -Y front. All forms editable in named collections.
"""
import bpy, math, sys, os
from math import sin, cos, pi, sqrt, exp, atan2
from mathutils import Vector
from pathlib import Path
studio = Path(__file__).resolve().parents[2]
args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
mode = args[0] if args else 'draft'
output = Path(args[1]) if len(args)>1 else studio/'out'
output.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
sc.name='Boon  |  Studio'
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
skin=mat('01  •  Spring green',mixcolor('91cc76',theme['viridian'],.11),.53,bump=.095)
headmat=skin.copy();headmat.name='02  •  Honey cheeks'
t=headmat.node_tree
c=t.nodes.new('ShaderNodeTexCoord');c.location=(-880,260)
sep=t.nodes.new('ShaderNodeSeparateXYZ');sep.location=(-670,260)
r=t.nodes.new('ShaderNodeValToRGB');r.location=(-440,260)
r.color_ramp.interpolation='EASE'
r.color_ramp.elements[0].position=.299;r.color_ramp.elements[0].color=rgb(theme['accent'])
r.color_ramp.elements[1].position=.414;r.color_ramp.elements[1].color=rgb(mixcolor('93d87f',theme['viridian'],.115))
t.links.new(c.outputs['Generated'],sep.inputs['Vector']);t.links.new(sep.outputs['Z'],r.inputs['Fac'])
t.links.new(r.outputs[0],t.nodes['Principled BSDF'].inputs['Base Color'])
spot=mat('Temple markings',mixcolor(theme['walletCore'],theme['viridian'],.42))
freckle=mat('Cheek freckles',mixcolor(theme['walletCore'],theme['viridian'],.31))
ink=mat('Soft ink',theme['walletCore'],.65)
pupil=mat('Pupils  •  deep sea','03212b',.21)
cream=mat('Eyes  •  custard','fff2cf',.39)
white=mat('Catchlights',theme['bone'],.26)
b=white.node_tree.nodes['Principled BSDF'];b.inputs['Emission Color'].default_value=rgb('fffbed');b.inputs['Emission Strength'].default_value=.8
cloth=mat('Hoodie  •  deep lagoon fleece',theme['backgroundDark'],.82,.084,.39)
dark=mat('Inner hood  •  petrol',theme['walletCore'],.86,.055,.22)
rib=mat('Cuffs and waistband',theme['ground'],.78,.06,.27)
stitch=mat('Seams  •  peacock',theme['borderMuted'],.79,.095,.24)
thread=mat('Cord  •  unbleached cotton',mixcolor(theme['bone'],theme['accent'],.4),.72,bump=.26)
brass=mat('Eyelets  •  satin brass',theme['accent'],.38,metal=.54)
shellmat=mat('Shell channels','244937',.56,bump=.2)
scutes=[mat('Shell  •  '+h,h,.5,bump=.14) for h in ['6b9a45','78a546','608c3f']]
gold=mat('Rim  •  marigold',theme['accent'],.41,bump=.14)
web=mat('Creases','638c41')
# Compress midtones on down-facing planes to recover the drawing's ink-blue shadows.
def plane_color(m,stops):
    t=m.node_tree;bs=t.nodes['Principled BSDF']
    g=t.nodes.new('ShaderNodeNewGeometry');g.location=(-890,400)
    dot=t.nodes.new('ShaderNodeVectorMath');dot.operation='DOT_PRODUCT';dot.location=(-670,400)
    dot.inputs[1].default_value=(-.47,-.5,.727)
    t.links.new(g.outputs['Normal'],dot.inputs[0])
    remap=t.nodes.new('ShaderNodeMapRange');remap.location=(-442,490)
    remap.inputs['From Min'].default_value=-1
    t.links.new(dot.outputs['Value'],remap.inputs[0])
    ramp=t.nodes.new('ShaderNodeValToRGB');ramp.location=(-225,560)
    cr=ramp.color_ramp;cr.interpolation='EASE'
    for i,(at,code) in enumerate(stops):
        el=cr.elements[i] if i<2 else cr.elements.new(at)
        el.position=at;el.color=rgb(code)
    t.links.new(remap.outputs['Result'],ramp.inputs['Fac'])
    t.links.new(ramp.outputs['Color'],bs.inputs['Base Color'])
plane_color(cloth,[(0,theme['walletCore']),(1,mixcolor(theme['lift'],theme['primary'],.367)),(.45,theme['ground']),(.704,theme['backgroundDark']),(.868,theme['lift'])])
plane_color(rib,[(0,theme['walletCore']),(1,theme['lift']),(.63,theme['ground'])])
plane_color(skin,[(0,'377457'),(1,'97d883'),(.47,'68aa69'),(.71,'84c674')])
plane_color(dark,[(0,theme['walletCore']),(1,theme['surface']),(.58,theme['walletCore'])])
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
def disc(name,project,m,rings=6,n=48):
    vs=[project(0,0)];fs=[]
    for j in range(1,rings+1):
        for a in sample(n):vs.append(project(j/rings*cos(a),j/rings*sin(a)))
        for i in range(n):
            p=(j-1)*n+i+1;q=(j-1)*n+(i+1)%n+1
            fs.append((0,p,q) if j==1 else (p-n,p,q,q-n))
    return mesh(name,vs,fs,m)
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
col('01   /   Head and markings')
loft('Head  •  soft chin',[[sphere(a,5.68+1.278*sin((i/64-.5)*pi)) for a in sample(112)] for i in range(65)],headmat,1)
for s in (-1,1):
    for i,(a,z,size,tilt) in enumerate([(1.00,6.16,.086,.37),(1.18,6.36,.106,.68),(1.38,6.51,.126,.78),(1.05,6.53,.059,.5),(1.46,6.18,.078,.5),(1.16,5.96,.105,.37),(1.39,5.83,.069,.4),(.957,5.81,.057,.41),(1.64,6.39,.06,.55),(1.7,6.04,.053,.5),(1.85,6.4,.092,.34),(2.164,6.225,.071,.66),(1.969,5.864,.058,.38),(2.04,6.685,.11,.53),(2.28,6.519,.065,.52),(2.288,5.994,.045,.45)]):
        def mark(u,v):
            return sphere(s*(a+size*(u*cos(tilt)+v*sin(tilt))/zone(z)[0]),z+size*(v*cos(tilt)-u*sin(tilt))*.87,.007)
        disc('Crown spot %02d'%i,mark,spot,4,32)
    for i,(a,z,r) in enumerate([(.91,5.46,.042),(1.04,5.395,.038),(.797,5.327,.032),(.94,5.26,.041),(1.128,5.25,.025),(.78,5.16,.026),(.66,5.24,.022)]):
        disc('Freckle %02d'%i,lambda u,v:sphere(s*(a+r*u),z+r*v,.009),freckle,3,20)
    disc('Nostril',lambda u,v:surf(s*.132+u*.032,5.202+v*.04,.011),ink,4,24)
line('A little smile',[surf(.245*t,4.897+.092*t*t+.022*t,.014) for t in [i/6 for i in range(-6,7)]],ink,.025,[.13,.53,.8,.91,1,1,1,1,1,.94,.83,.52,.12])

def eyes(wide=False):
    for s in [-1,1]:
        def ep(u,v,lift=0):
            a=s*.447+u*.35
            z=5.646+.515*v
            return sphere(a,z,.012+lift+.077*max(0,1-u*u-v*v))
        def upper(u):return .285+.043*s+.065*(1-u*u)-.072*u*s
        def ev(u,v):return v if wide or v<0 else upper(u)*v
        def edge(a):
            u=cos(a);v=sin(a)
            if not wide and v>0:v=min(v,upper(u))
            return (u,v)
        def ivory(u,v):
            if not wide and v>0:
                scale=sqrt(u*u+v*v)
                v=min(v,scale*upper(u/scale))
            return ep(u,v)
        disc('Cream eye',ivory,cream,20,112)
        line('Lower eye contour',[ep(*edge(a),.004) for a in sample(56)],ink,.018,closed=True)
        if not wide:
            vals=[i/12 for i in range(-12,13)]
            line('Heavy upper eyelid',[ep(u,upper(u),.008) for u in vals],ink,.033,[.12 if abs(u)==1 else .91+.12*s*u for u in vals])
            line('Upper lid crease',[ep(cos(a),sin(a),-.012) for a in [.56+i*.165 for i in range(13)]],freckle,.013,[.05,.45,.78,.89,1,1,1,1,.92,.81,.55,.3,.04])
        def iris(u,v,extra=0):
            return ep(-s*.19+.296*u,(-.097 if wide else -.164)+.377*v, .012+.024*(1-u*u-v*v)+extra)
        disc('Deep sea pupil',iris,pupil,10)
        disc('Window light',lambda u,v:iris(-.27+.195*u,.49+.144*v,.007),white,5,28)
        disc('Pin light',lambda u,v:iris(.27+.072*u,.25+.052*v,.006),white,4,20)
        vals=[i/12 for i in range(13)]
        line('Questioning brow',[sphere(s*(.215+.59*t),6.346+.124*sin(pi*t)+s*.035-.103*t+(.045 if wide else 0),.021) for t in vals],ink,.056,[.06,.61,.82,.94,1,1,.93,.85,.73,.61,.43,.24,.06])
relaxed=col('02   /   Just awake  •  default eyes')
eyes()
curious=col('03   /   Curious  •  alternate eyes')
eyes(True)
curious.hide_viewport=curious.hide_render=True
col('04   /   Sweater  •  fleece')
def core(name,rows,m,sub=2):
    return loft(name, [[(cx+rx*sin(a),cy-ry*cos(a),z) for a in sample(64)] for z,cx,cy,rx,ry in rows],m,sub)
def gauss(a):return exp(-a*a)
def curve_value(z,rows):
    for i,(a,b) in enumerate(zip(rows,rows[1:])):
        if z<=b[0]:
            t=(z-a[0])/(b[0]-a[0])
            vals=[]
            for k in range(1,len(a)):
                prev=rows[max(i-1,0)][k];nxt=rows[min(i+2,len(rows)-1)][k]
                vals.append(a[k]+(b[k]-a[k])*t*t*(3-2*t)+.5*t*(1-t)*((b[k]-prev)*(1-t)-(nxt-a[k])*t))
            return vals
    return rows[-1][1:]
def chest(z,a):
    w,d=curve_value(z,[(.936,1.219,.911),(1.059,1.414,1.077),(1.36,1.484,1.151),(1.93,1.482,1.12),
          (2.86,1.414,1.085),(3.4,1.385,1.041),(3.89,1.411,.976),(4.15,1.306,.926),(4.43,.76,.62)])
    x=sin(a);f=max(0,cos(a))
    def tuck(crest,width,depth):
        v=(z-crest)/width
        return depth*(.59*gauss((v+.99)*.75)-gauss(v*1.36)+.21*gauss((v-1.4)*.78))
    # Short overlapping compression folds run from the waistband to the underarms.
    fold=tuck(1.26+.091*x+.039*cos(5*a),.126,.088)*(.53+.47*f)
    fold+=tuck(1.62+.27*x+.135*x*x,.139,.15)*gauss((x+.28)/.71)*f
    fold+=tuck(1.423-.18*x+.17*x*x,.13,.109)*gauss((x-.64)/.4)*f
    fold+=tuck(1.965+.31*x+.31*x*x,.176,.083)*gauss((x-.37)/.55)*f
    fold+=tuck(2.07-.45*x+.43*x*x,.148,.142)*gauss((x+.67)/.4)*f
    fold+=tuck(2.33+.095*x+.56*x*x,.2,.108)*gauss((x-.79)/.36)*f
    fold+=tuck(3.17+.15*x+.73*x*x,.169,.069)*f
    fold-=.103*gauss((abs(x)-.58-.29*(3.6-z))/.083)*gauss((z-3.31)/.63)*f
    fold+=.027*sin(8*a+1.4*z)*gauss((z-1.37)/.43)+.017*cos(5*a-z)
    return ((w+.64*fold)*x,-.04-(d+fold)*cos(a),z+.032*sin(5*a+z))
loft('Pullover  •  weight and drape',[[chest(.936+3.494*j/80,a) for a in sample(88)] for j in range(81)],cloth,1)
def band(name,z0,z1,cx,cy,rx,ry,ribs,slant=0):
    def pt(a,h,r):
        d=r+.011*cos(a*ribs)
        return (cx+rx*d*sin(a),cy-ry*d*cos(a),z0+(z1-z0)*h+slant*sin(a))
    rows=[(.053,.589),(0,.84),(0,.89),(.02,.968),(.14,1),(.79,1.012),(.94,.991),(1,.89)]
    loft(name,[[pt(a,h,r) for a in sample(ribs*4)] for h,r in rows],rib,1,False)
    for h in (.171,.80):
        line('Bound edge',[pt(a,h,1.01) for a in sample(96)],dark,.011,closed=True)
band('Waistband  •  rib knit',.821,1.106,0,-.02,1.359,1.04,104)
# The cowl is a continuous loop. It pinches into a V below the chin and pools on the shell.
def cowl(a,rad,ht,fall=1):
    q=cos(a);side=sin(a)
    dip=(1-sqrt(.012+side*side))**2 if q>0 else 0
    w=rad+.047*sin(3*a+.8*ht)+.022*cos(5*a)
    return (w*side,-.075-(w*.91+.092)*q,ht-.105*q-.417*dip*fall+.105*max(0,-q)**2+.067*sin(3*a+.7)+.045*cos(5*a+ht)+.042*sin(6*a+1.7*ht))
hood=[
(.84,4.07,.75),(1.13,3.85,.79),(1.38,3.82,1),(1.523,3.935,.96),(1.58,4.061,1),
(1.58,4.112,1),(1.43,4.21,.92),(1.31,4.251,.88),(1.56,4.29,.79),
(1.694,4.382,.84),(1.61,4.563,.88),(1.514,4.68,.85),(1.38,4.71,.73),(1.22,4.673,.68),
(1.109,4.53,.56),(1.066,4.32,.43),(.89,4.22,.53)]
hoodObj=loft('Hood  •  folded collar',[[cowl(a,*row) for a in sample(96)] for row in hood],cloth,2,False,True)
hoodObj.data.materials.append(dark)
for f in hoodObj.data.polygons:
    if f.index>=13*96:f.material_index=1

ball('Under the hood',(0,-.22,4.131),(1.212,1.235,.695),dark)
for s in [-1,1]:
    a=.335*s
    x,y,z=cowl(a,1.637,4.407,.84)
    y-=.023
    def ring(name,rad,tube,m,dy):
        line(name,[(x+rad*cos(b),y+dy+rad*s*.27*cos(b),z+rad*sin(b)) for b in sample(24)],m,tube,closed=True)
    ring('Reinforced eyelet',.118,.037,rib,.024)
    ring('Antique brass eyelet',.093,.022,brass,0)
    ball('Cord opening',(x,y,z),(.091,.034,.091),ink)
    end=2.881+.059*s
    sx=.54*s
    drop=-1.236+.012*s
    line('Cotton drawstring',[(x,y-.02,z),(x+s*.018,y-.11,z-.054),(x+s*.049,y-.072,z-.206),(sx+.058,-1.505,3.514+.052*s),(sx+.020,drop-.059,3.189+.063*s),(sx,drop,end+.048)],thread,.054)
    ball('Stopper knot',(sx,drop,end),(.11,.108,.106),thread)
    line('Knot wrap',[(sx+.089*cos(a),drop+.093*sin(a),end+.03*cos(a)) for a in sample(16)],thread,.024,closed=True)
    line('Loose end',[(sx,drop,end),(sx+.023,drop-.003,end-.105),(sx+.033,drop+.004,end-.221)],thread,.056)
    ball('Aglet',(sx+.033,drop+.004,end-.205),(.057,.055,.076),brass)

col('05   /   Sleeves, cuffs and hands')
def soften(parts,main,res,passes):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in parts:ob.select_set(True)
    bpy.context.view_layer.objects.active=main
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.join()
    obj=bpy.context.object
    obj.data.remesh_voxel_size=res
    bpy.ops.object.voxel_remesh()
    bpy.ops.object.shade_smooth()
    smooth=obj.modifiers.new('Soft transitions','SMOOTH')
    smooth.factor=.91;smooth.iterations=passes
    return obj
for s in [-1,1]:
    shape=[(1.71,1.755,-.54,.35),(1.874,1.762,-.509,.527),(2.11,1.767,-.453,.546),
          (2.385,1.706,-.321,.589),(2.698,1.599,-.192,.532),(3.09,1.503,-.142,.528),
          (3.47,1.377,-.133,.544),(3.76,1.274,-.106,.528),(4.005,1.105,-.12,.376),(4.13,1.01,-.095,.137)]
    def sleeve(a,z):
        x,y,r=curve_value(z,shape)
        u=s*sin(a);v=cos(a)
        def dart(crest,width,size):
            t=(z-crest)/width
            return size*(.348*gauss(t-.99)-gauss(1.045*t)+.29*gauss(t+1.18))
        r+=dart(2.048+.128*u+.082*v+.033*s*sin(2*a),.128,.111)*(.66+.34*v)
        r+=dart(2.343-.129*u+.055*s*sin(2*a+.6*s),.161,.099)*(.7+.3*u)
        r+=dart(2.584+.119*u-.154*v+.023*s,.153,.114)*(.86+.14*v)
        r+=dart(2.79+.41*u-.17*v,.139,.106)*gauss((u+.26)/.62)
        r+=dart(2.839-.103*u+.21*v,.108,.107)*gauss((u-.51)/.532)
        r-=.065*gauss((u-.51-(3.47-z)*.6)/.157)*gauss((z-3.35)/.462)*max(0,v)
        r= .89*r+.11*curve_value(z,shape)[2]
        r+=.021*sin(3*a+2.8*z)+.014*sin(5*a-2*z)
        return (s*x+r*sin(a),y-1.095*r*v,z+.041*sin(a)*s)
    loft('Sleeve  •  elbow gathers',[[sleeve(a,1.71+2.42*j/65) for a in sample(68)] for j in range(66)],cloth,1)
    band('Cuff  •  rib knit',1.508,1.889,s*1.719,-.529,.449,.465,40,.056*s)
    base=set(group.objects)
    palm=core('Relaxed hand',[(z,s*x,y,r,d) for z,x,y,r,d in [
        (1.056,1.705,-.627,.283,.192),(1.16,1.695,-.614,.367,.265),
        (1.315,1.681,-.596,.392,.296),(1.437,1.706,-.543,.361,.298),
        (1.553,1.722,-.535,.314,.25),(1.709,1.723,-.531,.283,.227)]],skin)
    # Each digit curls slightly inward from the palm and ends at a different height.
    for j,(cx,cy,base_z,width) in enumerate([(1.469,-.747,.918,.146),(1.708,-.732,.889,.146),(1.939,-.68,.95,.141)]):
        core('Curled fingers',[(base_z+h,s*(cx+dx),cy+dy,width*rw,.191*rd) for h,dx,dy,rw,rd in [
            (0,-.055,.078,.25,.35),(.028,-.048,.061,.72,.66),(.091,-.043,.017,.955,.897),
            (.205,-.006,-.041,1.026,1),(.349,.015,.003,1.034,1),(.455,.011,.034,.828,.824)]],skin)
    core('Resting thumb',[(z,s*x,y,r,d) for z,x,y,r,d in [
        (1.127,1.466,-.924,.049,.045),(1.163,1.458,-.923,.123,.092),
        (1.259,1.427,-.889,.154,.138),(1.349,1.421,-.811,.161,.148),
        (1.432,1.445,-.731,.155,.154),(1.517,1.522,-.641,.146,.124),
        (1.561,1.596,-.62,.085,.081)]],skin)
    soften(set(group.objects)-base,palm,.014,7)
col('06   /   Legs and feet')
for s in [-1,1]:
    base=set(group.objects)
    leg=core('Foot  •  planted stance',[(z,s*x,y,r,d) for z,x,y,r,d in [
       (.003,.681,-.195,.481,.557),(.006,.685,-.205,.574,.666),
       (.083,.689,-.235,.61,.677),(.195,.691,-.237,.627,.689),
       (.322,.686,-.243,.592,.701),(.43,.678,-.156,.523,.614),
       (.508,.662,-.066,.45,.51),(.651,.65,.014,.433,.467),
       (.874,.637,.035,.508,.51),(1.122,.631,.037,.481,.466)]],skin)
    for j,(x,y,width,h) in enumerate([(.391,-.766,.245,.307),(.779,-.793,.247,.303),(1.097,-.714,.215,.278)]):
        core('Rounded toe',[(z*h,s*(x+dx),y+dy,width*rw,.324*rd) for z,dx,dy,rw,rd in [
            (.006,.012,0,.714,.74),(.023,.012,0,.954,.893),(.254,.012,0,1.01,1),
            (.548,.01,.011,.98,1),(.797,-.011,.062,.883,.908),(.997,-.024,.142,.646,.656),(1.102,-.043,.203,.329,.455)]],skin)
    foot=soften(set(group.objects)-base,leg,.015,15)
    # Blend the toe pads into one sole and angle the stance lightly outward.
    for v in foot.data.vertices:
        p=v.co
        x=p.x-s*.658
        p.x=s*.658+x*cos(.118)-s*p.y*sin(.118)
        p.y=p.y*cos(.118)+s*x*sin(.118)
        if p.z<.041:p.z=.002+.039*(max(0,p.z)/.041)**2
col('07   /   Shell and scutes')
# Polygonal plates follow one domed surface. Each cell has a rounded bevel and its own crown.
def back(u,v,height=0):
    return (1.69*u, .843+1.009*sqrt(max(0,1-.86*(u*u+v*v)))+height,2.837+1.735*v)
ball('Shell  •  foundation',(0,.825,2.837),(1.783,1.008,1.879),shellmat,res=80)
for i in range(12):
    a=tau*i/12
    def rim(b,d):
        radius=.965+.093*cos(d)
        return (1.68*radius*cos(b),1.151+.222*sin(d),2.837+1.759*radius*sin(b))
    rows=[]
    for j in range(15):
        b=a+((j/14)-.5)*(tau/12-.012)
        rows.append([rim(b,d) for d in sample(24)])
    loft('Gold edge %02d'%i,rows,gold,2)
def plate(points,i):
    nu=sum(x for x,y in points)/len(points)
    nv=sum(y for x,y in points)/len(points)
    # Clockwise in the x / z plane, so the face points backwards.
    points=sorted(points,key=lambda p:-atan2(p[1]-nv,p[0]-nu))
    edge=[]
    for j,(x,y) in enumerate(points):
        for f in [.07,.48,.93]:
            p,q=points[(j+1)%len(points)]
            edge.append((x+f*(p-x),y+f*(q-y)))
    def ring(r,h):
        return [back(nu+(x-nu)*r,nv+(y-nv)*r,h) for x,y in edge]
    loft('Scute %02d'%i,[ring(1,-.081),ring(.991,.012),ring(.949,.061),ring(.846,.086),ring(.53,.114),ring(.169,.138)],scutes[i%3],2)
# Voronoi cells clipped against the inner edge of the shell.
centers=[(0,0),(0,.6),(0,-.6),(.539,.31),(.539,-.31),(-.539,.31),(-.539,-.31),(.964,0),(-.964,0),(.565,.859),(-.565,.859),(.565,-.859),(-.565,-.859)]
for i,(x,y) in enumerate(centers):
    pts=[(.905*cos(a),.905*sin(a)) for a in sample(52)]
    for u,v in centers:
        if (u,v)==(x,y): continue
        def side(pt):return (pt[0]-(x+u)/2)*(u-x)+(pt[1]-(y+v)/2)*(v-y)
        out=[]
        for j,p in enumerate(pts):
            q=pts[(j+1)%len(pts)];l=side(p);k=side(q)
            if l<=0:out.append(p)
            if (l>0)!=(k>0):
                f=l/(l-k);out.append((p[0]+f*(q[0]-p[0]),p[1]+f*(q[1]-p[1])))
        pts=out
    if len(pts)>2:plate(pts,i)

col('08   /   Studio  •  lighting and camera')
def aim(o,at):o.rotation_euler=(Vector(at)-o.location).to_track_quat('-Z','Y').to_euler()
def light(name,p,w,size,h):
    data=bpy.data.lights.new(name,'AREA');data.energy=w;data.shape='DISK';data.size=size;data.color=rgb(h)[:3]
    o=bpy.data.objects.new(name,data);group.objects.link(o);o.location=p;aim(o,(0,0,3.45))
light('Sunrise softbox',(-4.8,-6.4,10.2),1070,4.35,'fff2cd')
light('Sky fill',(5.6,-5.8,6.7),418,5.25,'c4efff')
light('Gold edge',(2.2,4.3,8.6),1325,3.1,'ffca6b')
light('Rear window',(-4,5.2,6.4),708,3.1,'8de7ff')
light('Bounce',(0,-4,1.72),81,3,'ffeedc')
world=bpy.data.worlds.new('Dawn light');sc.world=world;world.use_nodes=True
world.node_tree.nodes['Background'].inputs[0].default_value=rgb('adcbdb')
world.node_tree.nodes['Background'].inputs[1].default_value=.27
floor=mat('Backdrop  •  jade',theme['backgroundDark'],.86)
bpy.ops.mesh.primitive_plane_add(size=600,location=(0,0,0))
stage=finish(bpy.context.object,'Studio floor',floor)
cam=bpy.data.cameras.new('Portrait  |  Orthographic')
cam.type='ORTHO';cam.ortho_scale=8.39
camera=bpy.data.objects.new('Orbit camera',cam);group.objects.link(camera);sc.camera=camera
def view(angle,alt=8,mid=3.45):
    a=angle*pi/180
    camera.location=(sin(a)*24,-cos(a)*24,mid+alt)
    aim(camera,(0,0,mid))
view(-32,3.45)
sc.render.engine='CYCLES'
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='OPTIX';prefs.refresh_devices()
for d in prefs.devices:d.use=d.type=='OPTIX'
sc.cycles.device='GPU' if any(d.use for d in prefs.devices) else 'CPU'
sc.cycles.use_denoising=True
sc.cycles.samples=12
sc.cycles.denoiser='OPTIX' if sc.cycles.device=='GPU' else 'OPENIMAGEDENOISE'
sc.render.resolution_percentage=100
sc.render.image_settings.file_format='PNG'
sc.render.image_settings.color_mode='RGB'
sc.render.use_persistent_data=True
sc.view_settings.view_transform='AgX'
sc.view_settings.look='AgX - Medium High Contrast'
def draw(name,w=640,h=768):
    sc.render.resolution_x=w;sc.render.resolution_y=h
    sc.render.filepath=str(output/(name+'.png'))
    bpy.ops.render.render(write_still=True)
def expression(awake):
    relaxed.hide_render=relaxed.hide_viewport=awake
    curious.hide_render=curious.hide_viewport=not awake
if mode=='draft':
    for idx,(a,b) in enumerate([(-33,3.18),(0,3.18),(-62,3.18),(31,3.18)]):
        expression(idx==3);view(a,b);draw('second'+str(idx),800,960)

# The camera, rather than the character, moves in the turntable.
if mode in ('final','spin'):
    for o in group.objects:
        o.hide_set(True)
    sc.render.fps=24
    sc.frame_start=1;sc.frame_end=120
    for i in range(121):
        view(-33+i*3,3.18)
        camera.rotation_euler.z=(-33+i*3)*pi/180
        camera.keyframe_insert(data_path='location',frame=i+1)
        camera.keyframe_insert(data_path='rotation_euler',frame=i+1)
    for i,n in [(1,'Three-quarter'),(12,'Front'),(42,'Profile'),(72,'Back'),(102,'Other side')]:
        sc.timeline_markers.new(n,frame=i)
    sc.frame_set(1)
    if mode=='spin':
        sc.cycles.samples=8
        sc.cycles.use_adaptive_sampling=False
        sc.render.resolution_x=800;sc.render.resolution_y=960
        sc.render.filepath=str(output/'orbit-')
        bpy.ops.render.render(animation=True)
    else:
        sc.cycles.samples=48
        sc.render.resolution_x=1600;sc.render.resolution_y=1920
        sc.render.filepath='//Boon-Orbit-'
        sc['Design']='MyBoon / Boon • Model review 02'
        sc['Expressions']='Enable either collection 02 or 03 for both viewport and render. Keep only one visible.'
        sc['Turntable']='Camera orbit on frames 1 to 120. Frame 1 is the hero angle.'
        sc['Palette']='MyBoon / Expo theme, apps/hybrid-expo/theme/tokens.ts. Fabric shadows use walletCore, ground, backgroundDark and lift.'
        sc['Stage']='Static character. The studio is hidden in the modelling viewport.'
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type=='VIEW_3D':
                    v=area.spaces.active
                    v.overlay.show_overlays=False
                    v.shading.color_type='MATERIAL'
                    v.shading.light='STUDIO'
                    v.shading.show_cavity=True
                    v.shading.cavity_type='WORLD'
                    v.region_3d.view_perspective='ORTHO'
                    v.region_3d.view_rotation=camera.rotation_euler.to_quaternion()
                    v.region_3d.view_distance=13
                    v.region_3d.view_location=Vector((0,0,3.45))
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active=None
        bpy.context.preferences.filepaths.save_version=0
        bpy.ops.wm.save_as_mainfile(filepath=str(output/'Boon-v2.blend'),compress=True)
        draw('Boon',1600,1920)
        for i,name in [(12,'Front'),(42,'Side'),(72,'Back')]:
            sc.frame_set(i);draw(name,1000,1200)
        sc.frame_set(1);expression(True)
        draw('Curious',1200,1440)
