"""Original, deterministic Blender/Godot art for Levers Adventure.

Run Blender in background with --python build_cinder_atlas.py -- all|architecture|figures|loot|showcase.
All output is generated under the Godot project; the source web game is untouched.
Coordinates as authored: Blender Z up, face -Y. GLB: Y up, face +Z.
"""
from pathlib import Path
import math
import random
import sys
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

HOME = Path(__file__).resolve().parent
PROJECT = HOME.parent
ASSETS = PROJECT / "assets"
sys.path.insert(0,str(HOME))
from render_metadata import strip_render_metadata
MODE = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv and len(sys.argv) > sys.argv.index("--") + 1 else "all"
SEED = 81713
bpy.context.preferences.filepaths.save_version = 0


def rgb(code):
    f = lambda t: t / 12.92 if t < .04045 else ((t + .055) / 1.055) ** 2.4
    return tuple(f(int(code[i:i+2],16)/255) for i in (0,2,4))


def material(name, glow=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = (.46, .40, .31, 1)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Tint"
    m.node_tree.links.new(attr.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = .83
    if glow:
        shader.inputs["Emission Color"].default_value = (*glow,1)
        shader.inputs["Emission Strength"].default_value = .38
    return m


def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    s = bpy.context.scene
    s.unit_settings.system = "METRIC"
    s.render.fps = 24
    return s, material("Cinder / Pigment"), material("Cinder / Emission", (.17,.105,.18))


class Vox:
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def box(self, at, size, color, angle=0, faces=None, patina=True):
        x,y,z = at
        a,b,c = (d/2 for d in size)
        v = [(-a,-b,-c),(a,-b,-c),(a,b,-c),(-a,b,-c),(-a,-b,c),(a,-b,c),(a,b,c),(-a,b,c)]
        co, si = math.cos(angle), math.sin(angle)
        self.poly([(x+vx*co-vy*si, y+vx*si+vy*co,z+vz) for vx,vy,vz in v],
                  [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],color,faces,patina)

    def poly(self, verts, polygons, color, faces=None, patina=False):
        first = len(self.v)
        self.v.extend(verts)
        tint = rgb(color)
        for i, f in enumerate(polygons):
            if faces is None or i in faces:
                self.f.append(tuple(first+k for k in f))
                k = (.69,1.08,.97,.86,.78,.91)[i%6] if patina else 1
                self.c.append(tuple(min(1,v*k) for v in tint)+(1,))

    def bar(self, a, b, w, color, depth=None):
        # A square-section beam aligned between arbitrary endpoints.
        x1,x2=Vector(a),Vector(b)
        along=(x2-x1).normalized()
        q = along.cross(Vector((0,0,1)) if abs(along.z)<.92 else Vector((1,0,0))).normalized()
        r = along.cross(q).normalized()
        u,v=q*w/2,r*(depth or w)/2
        verts=[x1-u-v,x1+u-v,x1+u+v,x1-u+v,x2-u-v,x2+u-v,x2+u+v,x2-u+v]
        self.poly(verts, [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)], color, patina=True)

    def obj(self, name, mat, group, parent=None, location=(0,0,0)):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        col = me.color_attributes.new(name="Tint",type="FLOAT_COLOR",domain="CORNER")
        for p, tint in zip(me.polygons,self.c):
            for i in p.loop_indices: col.data[i].color=tint
        me.color_attributes.active_color=col
        ob=bpy.data.objects.new(name,me)
        group.objects.link(ob)
        ob.parent=parent
        ob.location=location
        ob.data.materials.append(mat)
        return ob


def collection(name):
    c=bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(c)
    return c


def empty(name,c,parent=None,location=(0,0,0)):
    o = bpy.data.objects.new(name,None)
    c.objects.link(o)
    o.parent=parent
    o.location=location
    return o


def export(c, where):
    path=ASSETS / where
    path.parent.mkdir(parents=True,exist_ok=True)
    for o in bpy.context.selected_objects: o.select_set(False)
    for o in c.all_objects: o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True,
        export_animation_mode="NLA_TRACKS", export_frame_range=False,
        export_cameras=False, export_lights=False, export_apply=False,
        export_extras=True, export_materials="EXPORT")
    for o in c.all_objects: o.select_set(False)


def motion(o,name,channel,keys,index=None):
    """Stash a local transform clip (0..n in Blender frames, glTF in seconds)."""
    o.animation_data_create()
    action=bpy.data.actions.new(name)
    o.animation_data.action=action
    value=getattr(o,channel)
    rest=tuple(value)
    for f, val in keys:
        if index is None:
            setattr(o,channel,val);o.keyframe_insert(channel,frame=f)
        else:
            value[index]=val;o.keyframe_insert(channel,index=index,frame=f)
    o.animation_data.action=None
    t=o.animation_data.nla_tracks.new()
    t.name=name
    st=t.strips.new(name,keys[0][0],action)
    st.blend_type='REPLACE'
    t.mute=True
    setattr(o,channel,rest)


WALL={
 "Brick":("34353d",("66646d","5b5c65","766b67","4d4e5a","5b5452")),
 "MossBrick":("303931",("5b6760","536155","707368","414f4b","465548")),
 "Skulls":("2d292b",("514a4a","574e47","655751","453d40")),
 "Cave":("282e38",("495568","526076","3d4b5c","5c6470","323d4d")),
 "Mine":("3b2b26",("594034","6e4e3a","594239","705440","4b3631")),
 "Cursed":("302636",("48405c","554564","40334d","5d4967","372c48")),
}
FLOOR={
 "Cobble":("34333a",("555461","656372","464856","515663","5a5560")),
 "Bones":("362b31",("504346","6b5149","594850","544645")),
 "Dirt":("382c26",("614633","5a4437","635040","513d32")),
 "Cave":("282d39",("4b5161","545866","3e4858","4e5a64")),
 "Cursed":("2b2132",("493953","4d3e60","41324b","5d4372")),
 "Stone":("302c3a",("484654","4c4357","514858","3d4050")),
 "Beams":("352822",("564235","4e3b30","625141","493930")),
}
BONE="cfb58b"; SHADE="755d4b"; HOLE="211925"; MOSS="7b8554"; WOOD="664333"; IRON="53586b"; GOLD="bc915b"; GLOW="f67642"; DARK="262834"


def wall(family, seed):
    rnd=random.Random(seed)
    ground,boulders=WALL[family]
    v=Vox()
    v.box((0,.13,1),(2,.26,2),ground)
    if family in {"Brick","MossBrick","Skulls","Cursed"}:
        for j in range(5):
            # Differing bond; all profiles terminate against the same seam.
            where=[-1.0]
            widths=[.31+.035*rnd.random(),.42,.51,.46] if j%2==0 else [.52,.47,.44,.33]
            for w in widths: where.append(where[-1]+w)
            where.append(1.)
            for lo,hi in zip(where,where[1:]):
                depth=rnd.uniform(.026,.06)
                mid=.196+j*.4+(rnd.random()-.5)*.032
                size=.36+rnd.uniform(-.019,.011)
                mid=max(size/2,min(2-size/2,mid))
                v.box(((lo+hi)/2,-depth/2,mid),(hi-lo-.024,depth,size),rnd.choice(boulders),faces=(1,2,3,5))
    elif family=="Cave":
        for j in range(4):
            cuts=[-1,-.60+rnd.uniform(-.10,.10),-.11+rnd.uniform(-.12,.12),.36+rnd.uniform(-.10,.10),1]
            for lo,hi in zip(cuts,cuts[1:]):
                z=.24+j*.5
                d=rnd.uniform(.035,.076)
                v.box(((lo+hi)/2,-d/2,z),(hi-lo-.035,d,.43+rnd.uniform(-.045,.04)),rnd.choice(boulders),faces=(1,2,3,5))
        for i in range(18):
            x=rnd.uniform(-.81,.81); z=rnd.uniform(.10,1.85)
            v.box((x,-.064,z),(rnd.uniform(.07,.24),.029,rnd.uniform(.05,.13)),rnd.choice(("596877","637785","74737e")),faces=(1,2,3,5))
            v.box((x+.036,-.074,z+.032),(.065,.009,.038),rnd.choice(("839099","72828d","918e89")),faces=(2,))
    elif family=="Mine":
        for j in range(5):
            for k in range(4):
                v.box((-.75+.5*k+rnd.uniform(-.01,.01),-.017,.20+.4*j),(.47,.034,.36),rnd.choice(boulders),faces=(1,2,3,5))
        for x in (-.77,.77):
            v.box((x,-.044,1),(.19,.072,1.98),"815d43")
            v.box((x-.04,-.071,1),(.042,.014,1.92),"a27c54",faces=(2,))
            for z in (.22,1.70):
                v.box((x,-.077,z),(.10,.005,.105),IRON,faces=(2,))
        for z in (.355,1.61):
            v.box((0,-.045,z),(1.6,.062,.17),WOOD)
            v.box((0,-.077,z+.051),(1.6,.004,.021),"a27c54",faces=(2,))
    if family=="MossBrick":
        for i in range(15):
            col=rnd.choice(("53663e","667d49","889462","4d6745"))
            x=rnd.uniform(-.87,.85); z=rnd.uniform(.07,1.81)
            v.box((x,-.066,z),(rnd.uniform(.07,.20),.013,rnd.uniform(.028,.12)),col,faces=(1,2,3,5))
    if family=="Skulls":
        for x,z in [(-.56,1.17),(.11,.77),(.55,1.42)]:
            v.box((x,-.070,z),(.17,.016,.17),BONE,faces=(1,2,3,5))
            v.box((x,-.070,z-.103),(.11,.018,.062),SHADE,faces=(1,2,3,5))
            for eye in (-.045,.045):
                v.box((x+eye,-.0785,z+.02),(.045,.002,.048),HOLE,faces=(2,))
            v.box((x,-.079,z-.035),(.030,.001,.04),HOLE,faces=(2,))
    if family=="Cursed":
        for i in range(8):
            col=rnd.choice(("996287","b482ae","8b557e","795183"))
            x=rnd.uniform(-.81,.81);z=rnd.uniform(.14,1.86)
            v.box((x,-.072,z),(.039,.012,rnd.uniform(.10,.24)),col,faces=(1,2,3,5))
            v.box((x+.05,-.077,z+.03),(.13,.003,.022),col,faces=(2,))
    return v


def floor(family,seed,ceil=False):
    rnd=random.Random(seed)
    base,stones=FLOOR[family]
    sign=-1 if ceil else 1
    v=Vox()
    v.box((0,0,-.035*sign),(2,2,.07),base)
    if family=="Beams":
        for y in (-.70,0,.70):
            v.box((0,y,-.040),(2,.17,.08),"856047")
            v.box((0,y+.045,-.080),(1.98,.024,.004),"a78161",faces=(0,))
        for y in (-.90,-.46,-.25,.23,.47,.92):
            v.box((0,y,-.010),(1.99,.15,.02),rnd.choice(stones),faces=(0,))
    else:
        for j in range(3):
            y=(j-1)*.662
            edges=[-.993,-.35+rnd.uniform(-.14,.14),.32+rnd.uniform(-.14,.14),.993]
            for lo,hi in zip(edges,edges[1:]):
                h=rnd.uniform(.009,.032)
                v.box(((lo+hi)/2,y,h*sign/2),(hi-lo-.023,.623,h),rnd.choice(stones),faces=((0 if ceil else 1),2,3,4,5))
        if family in {"Bones","Cursed","Cave"}:
            for i in range(4):
                x=rnd.uniform(-.81,.81); y=rnd.uniform(-.81,.81)
                color=rnd.choice({"Bones":("c7ab82","98765c"),"Cursed":("936990","ad80b5"),"Cave":("6f7485","778d91")}[family])
                v.box((x,y,.035*sign),(.18,.055,.006),color,rnd.random()*math.tau,faces=(0 if ceil else 1,2))
    return v


def corner():
    v=Vox()
    v.box((0,0,1),(.262,.262,2),"49444e")
    for i in range(10):
        z=.10+i*.2;s=.3 if i in (0,9) else .288
        v.box((0,0,z),(s,s,.17),("665f66","57505b","4f4a54")[i%3])
    return v


def lighting(s, position, target, type="AREA", energy=800, color=(1,.72,.44), size=5, name="Key"):
    d=bpy.data.lights.new(name,type)
    d.energy=energy;d.color=color
    if type=="AREA":d.shape="DISK";d.size=size
    if type=="POINT":d.shadow_soft_size=size
    ob=bpy.data.objects.new(name,d);s.collection.objects.link(ob)
    ob.location=position
    if type=="AREA": ob.rotation_euler=(Vector(target)-ob.location).to_track_quat('-Z','Y').to_euler()
    return ob


def camera(s,loc,target,ortho=None):
    d=bpy.data.cameras.new("Camera")
    o=bpy.data.objects.new("Camera",d)
    s.collection.objects.link(o)
    o.location=loc
    o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
    if ortho:d.type='ORTHO';d.ortho_scale=ortho
    else:d.lens=25
    s.camera=o
    return o


def setup_render(s,w,h,transparent=False,samples=12):
    s.render.engine='CYCLES'
    s.cycles.device='CPU'
    s.cycles.samples=samples
    s.cycles.use_denoising=False
    s.cycles.max_bounces=4
    s.render.threads_mode='FIXED'
    s.render.threads=6
    s.render.resolution_x=w;s.render.resolution_y=h;s.render.resolution_percentage=100
    s.render.film_transparent=transparent
    s.render.image_settings.file_format='PNG'
    s.render.image_settings.color_mode='RGBA' if transparent else 'RGB'
    s.view_settings.view_transform='AgX'
    s.world=bpy.data.worlds.new("Cinder / Distant blue")
    s.world.use_nodes=True
    bg=s.world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value=(.105,.125,.18,1)
    bg.inputs[1].default_value=.31


def render(s,p):
    p.parent.mkdir(parents=True,exist_ok=True)
    s.render.filepath=str(p)
    bpy.ops.render.render(write_still=True)
    strip_render_metadata(p)


def architecture():
    s,M,G = start()
    bunch=[]
    for fi,fam in enumerate(WALL):
        for i,a in enumerate("ABC"):
            n=f"Wall_{fam}_{a}";c=collection(n);v=wall(fam, SEED+fi*127+i)
            assert sum(len(f)-2 for f in v.f) <= 400, n
            bunch.append((v.obj(n,M,c),fi,i))
            export(c,f"env/modules/{n}.glb")
    for fi,fam in enumerate(FLOOR):
        ceil=fam in ("Stone","Beams")
        for i,a in enumerate("ABC"):
            n=f"{'Ceil' if ceil else 'Floor'}_{fam}_{a}";c=collection(n);v=floor(fam, SEED+fi*193+i,ceil)
            assert sum(len(f)-2 for f in v.f) <= 120, n
            bunch.append((v.obj(n,M,c),fi+6,i))
            export(c,f"env/modules/{n}.glb")
    c=collection("Corner_Stone_A");o=corner().obj(c.name,M,c);export(c,"env/modules/Corner_Stone_A.glb")
    for o,fi,i in bunch:o.location=(i*2.35,(fi%6)*2.65,(0 if fi<6 else 3.1+(fi//12)*1.3))
    o.location=(7.1,0,0)
    bpy.ops.wm.save_as_mainfile(compress=True,filepath=str(HOME/"Cinder_Architecture.blend"))


def face_detail(v,x,y,z,c):
    for side in (-1,1):
        v.box((x+side*.048,y,z),(.050,.018,.035),c)


def skull(v,x,y,z,w=.36):
    s=w/.36
    v.box((x,y,z),(w,.29*s,.32*s),BONE)
    v.box((x,y-.005*s,z-.19*s),(.24*s,.23*s,.115*s),SHADE)
    for d in (-1,1):
        v.box((x+d*.078*s,y-.148*s,z+.026*s),(.079*s,.023*s,.073*s),HOLE)
        v.box((x+d*.06*s,y-.130*s,z-.170*s),(.040*s,.019*s,.070*s),BONE)
    v.box((x,y-.151*s,z-.047*s),(.052*s,.026*s,.064*s),HOLE)


def props():
    s,M,G=start()
    for i,key in enumerate(("door","portcullis","chest","lever","torch","torch_cursed","button","plate","spikes","stairs")):
        title={"portcullis":"Portcullis","torch_cursed":"Torch_Cursed"}.get(key,key.title())
        c=collection(title)
        o=empty(title,c)
        v=Vox()
        if key in ("door","portcullis"):
            for x in (-.88,.88):
                for j in range(8):
                    v.box((x,0,.112+j*.232),(.23,.36,.226),("635a64","5b5360","6c6370")[j%3])
                for z in (.19,1.41):
                    v.box((x,-.193,z),(.21,.045,.080),GOLD)
            for x in (-.68,-.46,-.23,0,.23,.46,.68):
                v.box((x,0,1.86),(.228,.36,.24),"655d6a")
            pivot=( -.765,0,0) if key=="door" else (0,0,0)
            p=empty("Door_Hinge" if key=="door" else "Portcullis_Lift",c,o,pivot)
            blade=Vox()
            if key=="door":
                for j in range(7):
                    x=.107+j*.217
                    blade.box((x,0,.866),(.205,.14,1.70),("745044","664435","855c48")[j%3])
                    blade.box((x-.07,-.075,.925),(.023,.013,1.47),"8f6a50",faces=(2,))
                for z in (.27,.71,1.30):
                    blade.box((.758,-.082,z),(1.53,.036,.10),IRON)
                    for x in (.12,.44,.76,1.08,1.39):blade.box((x,-.109,z),(.058,.024,.057),GOLD)
                blade.box((1.32,-.115,.92),(.21,.077,.29),IRON)
                blade.box((1.32,-.157,.94),(.042,.010,.082),DARK)
                motion(p,"open","rotation_euler",[(0,0),(6,.24),(24,1.53)],2)
            else:
                for x in (-.73,-.49,-.245,0,.245,.49,.73):
                    blade.box((x,0,.985),(.092,.12,1.58),IRON)
                    blade.box((x,0,.135),(.064,.091,.14),"788195")
                for z in (.32,.90,1.50):
                    blade.box((0,0,z),(1.56,.18,.112),IRON)
                    for x in (-.73,-.49,-.245,0,.245,.49,.73):blade.box((x,-.101,z),(.055,.025,.052),GOLD)
                motion(p,"open","location",[(0,0),(6,.20),(24,1.77)],2)
            blade.obj(title+"_Moving",M,c,p)
        elif key=="chest":
            for j in range(4):
                v.box((0,0,.093+j*.09),(1.02,.62,.086),("8d5338","74432e","6b3b2b")[j%3])
            for x in (-.455,.455):
                for z in (.045,.32):
                    v.box((x,0,z),(.14,.665,.088),IRON)
                for y in (-.305,.305):
                    v.box((x,y,.18),(.135,.047,.31),IRON)
                    for z in (.075,.288):v.box((x,y-.028,.04+z),(.075,.054,.06),GOLD)
            v.box((0,-.335,.25),(.23,.14,.19),"c6a066")
            v.box((0,-.412,.251),(.046,.018,.073),DARK)
            p=empty("Chest_Lid_Pivot",c,o,(0,.27,.363))
            blade=Vox()
            for j in range(4):
                y=-.03-.163*j
                blade.box((0,y,.034),(1.03,.158,.15-.019*abs(1.5-j)),("915637","ae7049","996243","77462e")[j])
            for x in (-.365,.365):
                blade.box((x,-.28,.074),(.104,.622,.076),IRON)
            blade.obj("Chest_Lid",M,c,p)
            motion(p,"open","rotation_euler",[(0,0),(5,-.16),(24,-1.25)],0)
        elif key=="lever":
            v.box((0,.005,.235),(.44,.15,.47),"635a63")
            v.box((0,-.09,.24),(.25,.095,.25),IRON)
            for x in (-.14,.14):
                for z in (.08,.38):v.box((x,-.085,z),(.052,.026,.057),GOLD)
            p=empty("Lever_Handle_Pivot",c,o,(0,-.115,.24))
            blade=Vox()
            blade.bar((0,-.015,0),(0,-.185,.27),.075,"8c6a55")
            blade.box((0,-.192,.28),(.18,.16,.12),"a14e46")
            blade.box((0,-.211,.305),(.14,.14,.065),"c87156")
            blade.obj("Lever_Handle",M,c,p)
            motion(p,"pull","rotation_euler",[(0,0),(6,.24),(20,1.39)],0)
        elif key.startswith("torch"):
            v.box((0,0,.13),(.15,.11,.25),IRON)
            v.bar((0,-.04,.23),(0,-.24,.42),.095,"76614d")
            v.bar((0,-.19,.25),(0,-.24,.52),.105,"7e583d")
            v.box((0,-.235,.47),(.20,.20,.16),IRON)
            for x in (-.068,0,.068):v.box((x,-.34,.476),(.039,.04,.121),GOLD)
            p=empty("Torch_Flame",c,o,(0,-.25,.55))
            fire=Vox()
            cursed=key.endswith("cursed")
            cols=("a937c5","e58ef0","f0c3ff") if cursed else ("b83527","ff8a45","ffca70")
            lum=material("Cinder / Lilac flame",(0.22,.025,.42)) if cursed else material("Cinder / Amber flame",(.42,.055,.006))
            fire.box((0,0,.085),(.195,.17,.18),cols[0])
            fire.box((0,-.07,.145),(.128,.12,.225),cols[1])
            fire.box((.04,-.041,.235),(.090,.091,.210),cols[1])
            fire.box((-.04,-.081,.19),(.072,.09,.15),cols[2])
            fire.box((.069,-.009,.357),(.057,.062,.10),cols[2])
            fire.obj("Torch_Glow",lum,c,p)
            motion(p,"flicker","scale",[(0,(1,1,1)),(5,(.94,1,1.12)),(9,(1.04,.92,.89)),(14,(1,1,1))])
        elif key=="button":
            v.box((0,0,.20),(.44,.18,.39),"6d6270")
            for x in (-.14,.14):
                for z in (.11,.30):v.box((x,-.099,z),(.042,.027,.042),GOLD)
            p=empty("Button_Press",c,o,(0,-.12,.20))
            blade=Vox()
            blade.box((0,0,0),(.21,.12,.18),IRON)
            blade.box((0,-.069,0),(.146,.038,.127),"9c6154")
            blade.obj("Button_Cap",M,c,p)
            motion(p,"press","location",[(0,-.12),(5,-.060),(13,-.12)],1)
        elif key=="plate":
            v.box((0,0,.018),(1.19,1.11,.036),"383342")
            p=empty("Plate_Press",c,o)
            blade=Vox()
            blade.box((0,0,.047),(1.08,1.00,.050),IRON)
            blade.box((0,0,.079),(.96,.88,.015),"696474")
            for x in (-.35,.35):
                for y in (-.30,.30):blade.box((x,y,.095),(.15,.13,.022),GOLD)
            blade.obj("Plate_Top",M,c,p)
            motion(p,"press","location",[(0,0),(6,-.032),(18,0)],2)
        elif key=="spikes":
            v.box((0,0,.018),(1.28,1.24,.035),"3d3945")
            p=empty("Spike_Rack",c,o,(0,0,-.48))
            blade=Vox()
            for x in (-.42,0,.42):
                for y in (-.36,0,.36):
                    v.box((x,y,.043),(.19,.17,.022),DARK)
                    blade.box((x,y,.18),(.093,.092,.35),IRON)
                    blade.box((x,y,.382),(.062,.065,.09),"778097")
                    blade.box((x,y,.444),(.032,.032,.045),"aeaeb6")
            blade.obj("Spike_Tips",M,c,p)
            motion(p,"strike","location",[(0,-.48),(4,.055),(10,.055),(24,-.48)],2)
        elif key=="stairs":
            for j in range(8):
                z=-.08-j*.155
                v.box((0,-.86+j*.246,z),(1.52,.244,.22),("625967","564c58","5f5561")[j%3])
                v.box((0,-.961+j*.246,z+.109),(1.47,.034,.027),"7e6a72")
            for x in (-.83,.83):
                v.box((x,0,.015),(.15,2,.16),"5a4d5a")
            v.box((0,-.96,-.065),(1.8,.12,.24),"544957")
        v.obj(title+"_Base",M,c,o)
        export(c,f"props/models/{key}.glb")
        o.location=((i%5)*2.6,(i//5)*3.05,0)
    bpy.ops.wm.save_as_mainfile(compress=True,filepath=str(HOME/"Cinder_Mechanisms.blend"))


HERO = {
    # fabric, trim, skin, hair, eye, boot
    "dwarf":("814932","bf8052","b37960","7c4230","6c9a9c","49353c"),
    "knight":("586581","a0a9ba","d2937c","573d37","5693a8","414452"),
    "elf":("566549","a9a16a","ca9876","bda26e","80a977","42383c"),
    "wizard":("594d75","9987ac","c5a084","c7bcac","8caec0","413849"),
    "rogue":("594451","8e6779","b47a6c","40283a","71a9a1","513c42"),
    "veteran":("63545a","938896","aa7862","837779","b1a898","403741"),
    "necromancer":("434750","927aaa","ac9a93","575361","a1d1b3","322b3c"),
    "priestess":("a88770","e4bf87","bb836e","694d43","a1b1b8","633c52"),
}

ENEMY = {
    "cultist":("5f354f","a06175","bd8d75","492e48","d5a277","3b293d"),
    "zombie":("5f5143","8b7752","839574","5e614e","b6ba7c","443736"),
    "skeleton":("695b55","9d826d","cbb293","6b5b54","b4a58c","534b51"),
    "troll":("635d4b","8c785f","728470","4a6257","e9b873","455e53"),
    "succubus":("683d60","ba7597","a6727e","38283e","e6b369","503046"),
}
HEIGHT = {"rat":.42,"slime":.91,"spider":1.12,"cultist":1.73,"zombie":1.82,"skeleton":1.73,"troll":1.94,"succubus":1.82,
          "dwarf":1.42,"knight":1.71,"elf":1.78,"wizard":1.78,"rogue":1.63,"veteran":1.75,"necromancer":1.81,"priestess":1.69}

def needle(v,p,w,h,color):
    x,y,z=p
    d=w/2
    v.poly([(x-d,y-d,z),(x+d,y-d,z),(x+d,y+d,z),(x-d,y+d,z),
            (x-d,y-d,z+h*.60),(x+d,y-d,z+h*.60),(x+d,y+d,z+h*.60),(x-d,y+d,z+h*.60),
            (x+d*.23,y-d*.19,z+h)],
           [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,8),(5,6,8),(6,7,8),(7,4,8)],
           color,patina=True)


def humanoid(k,c,body,M,G):
    a=1.28 if k=="troll" else 1.18 if k=="dwarf" else 1
    fabric,trim,skin,hair,iris,boot=(ENEMY if k in ENEMY else HERO)[k]
    robe=k in ("wizard","priestess","necromancer","cultist")
    v=Vox(); highlights=Vox()
    if k=="skeleton":
        # Hollow ribcage; no solid black torso behind the bones.
        v.bar((0,.086,.78),(0,.086,1.38),.091,BONE)
        v.box((0,.041,.826),(.34,.18,.16),SHADE)
        for i in range(5):
            z=.94+.085*i
            w=(.145+.019*(1-abs(i-2)/2))
            for t in (-1,1):
                v.bar((0,.078,z),(t*w,-.03,z+.019),.048,BONE)
                v.bar((t*w,-.03,z+.019),(t*.060,-.129,z-.015),.040,BONE)
        v.box((0,-.12,1.20),(.087,.077,.32),BONE)
        skull(v,0,-.030,1.541,.305)
        v.box((0,.01,1.69),(.318,.31,.095),"686171")
        v.box((0,-.16,1.669),(.36,.071,.058),"9e8e87")
        v.box((0,-.208,1.705),(.080,.051,.056),GOLD)
        for d in (-1,1):v.box((d*.066,-.167,1.565),(.038,.009,.019),"da9b52")
    else:
        torso_w=.42*a; y_depth=.28*a
        if robe:
            for j in range(6):
                w=torso_w + (5-j)*.027
                v.box((0,.015,.455+.108*j),(w,.27+(5-j)*.023,.111),fabric)
                if j%2==0:
                    v.box((0,-.135-(5-j)*.011,.465+.108*j),(.10,.026,.103),trim)
            v.box((0,-.01,1.112),(torso_w,y_depth,.30),fabric)
            for x in (-.12,.12):v.box((x,-.178,1.145),(.052,.026,.286),trim)
        else:
            for j in range(4):
                z=.89+.104*j
                v.box((0,.005,z),(torso_w*(.88+.054*j),y_depth,.118),fabric)
                for d in (-1,1):
                    v.box((d*.12*a,-y_depth/2-.011,z),(.078*a,.025,.052),trim if j%2==1 else fabric)
        v.box((0,-.004,.90),(torso_w+.045,y_depth+.059,.079),boot)
        v.box((0,-.17*a,.903),(.128,.058,.097),GOLD)
        v.box((0,-.204*a,.904),(.069,.019,.045),DARK)
        for d in (-1,1):
            v.box((d*.16*a,-.14*a,.877),(.042,.051,.095),GOLD)
        v.box((0,.014,1.36),(.134*a,.156,.155),skin)
        z=1.54
        d=.267*a
        v.box((0,-.011,z),(.288*a,d,.309),skin)
        v.box((0,-.016,z-.159),(.211*a,.240*a,.095),skin)
        v.box((0,-d/2-.037,z-.014),(.073*a,.075,.067),skin)
        v.box((0,-d/2-.018,z-.092),(.097*a,.022,.023),"693f42" if k!="zombie" else "50444a")
        for t in (-1,1):
            pos=t*.075*a
            v.box((pos,-d/2-.017,z+.035),(.064*a,.025,.047),DARK)
            v.box((pos,-d/2-.032,z+.035),(.031*a,.009,.020),iris)
            v.box((pos,-d/2-.034,z+.080),(.081*a,.023,.023),hair)
            v.box((t*.155*a,.014,z+.017),(.054*a,.111,.099),skin)
        if k not in ("troll","zombie"):
            v.box((0,.025,z+.168),(.303*a,.283*a,.069),hair)
            v.box((0,.130,z+.075),(.30*a,.105,.225),hair)
        if k in ("dwarf","wizard","veteran","necromancer","troll"):
            for j in range(3 if k=="veteran" else 5):
                v.box((0,-.137*a-.022*(j%2),1.452-.041*j),((.219-.027*j)*a,.074+.011*j,.054),hair)
            if k in ("dwarf","troll"):
                for d in (-1,1):
                    v.box((d*.079*a,-.195*a,1.35),(.060,.068,.071),GOLD if k=="dwarf" else BONE)
        if k=="knight":
            v.box((0,0,1.713),(.321,.323,.106),trim)
            v.box((0,-.16,1.668),(.356,.077,.067),"8696aa")
            for x in (-.133,.133):
                v.box((x,-.162,1.57),(.082,.081,.175),"8895ae")
            v.box((0,-.113,1.801),(.075,.20,.095),"bb693d")
        if k in ("rogue","cultist","necromancer"):
            v.box((0,.145,1.498),(.397,.195,.386),fabric)
            v.box((0,.013,1.738),(.357,.405,.116),fabric)
            v.box((0,-.179,1.756),(.283,.120,.075),trim)
            for d in (-1,1):
                v.box((d*.167,-.077,1.548),(.089,.223,.318),fabric)
                v.box((d*.169,-.204,1.620),(.039,.039,.127),trim)
            if k in ("cultist","necromancer"):
                highlights.box((0,-.207,1.289),(.09,.036,.091),"944fa9" if k=="cultist" else "7db991")
        if k=="elf":
            for t in (-1,1):
                v.bar((t*.15,.012,1.554),(t*.231,.019,1.699),.077,skin,.054)
                v.box((t*.129,-.006,1.663),(.091,.215,.146),hair)
            v.box((0,-.158,1.669),(.302,.046,.039),trim)
            v.box((0,-.191,1.673),(.055,.033,.059),"94a5b1")
        if k=="wizard":
            for i,(w,h) in enumerate(((.527,.055),(.329,.097),(.285,.109),(.213,.091),(.122,.091))):
                v.box((.013*i,-.002,1.727+i*.075),(w,w*.78,h),fabric if i!=1 else trim)
            v.box((.018,-.168,1.798),(.070,.062,.066),GOLD)
        if k=="priestess":
            v.box((0,.014,1.697),(.336,.305,.078),GOLD)
            for t in (-1,1):
                v.box((t*.144,.054,1.555),(.092,.305,.286),trim)
            highlights.box((0,-.155,1.702),(.059,.071,.054),"b6bed6")
        if k in ("troll","succubus"):
            for t in (-1,1):
                start=(t*.121*a,.056,1.68); mid=(t*.185*a,.056,1.80);end=(t*.203*a,.012,1.90)
                v.bar(start,mid,.106,BONE)
                v.bar(mid,end,.069,SHADE)
            if k=="troll":
                for t in (-1,1):v.bar((t*.101*a,-.155,1.444),(t*.145*a,-.172,1.557),.061,SHADE)
        if k=="succubus":
            for d in (-1,1):
                # Pixel stairs forming the swept-back silhouette of a wing.
                for j in range(6):
                    x=d*(.26+.086*j);y=.14+.032*j
                    z=1.34+.055*j
                    v.box((x,y,z),(.106,.092,max(.075,.52-.078*j)),"684061" if j%2 else "744468")
                    v.box((x,y-.048,z+.241-.039*j),(.113,.039,.065),"9e617f")
                v.bar((d*.22,.12,1.456),(d*.705,.315,1.68),.066,"70445f")
        if k=="zombie":
            for d in (-1,1):
                v.box((d*.108,-.163,1.15),(.087,.045,.099),"7e4749")
            v.box((-.088,-.156,1.553),(.088,.037,.057),"7b4b50")
    v.obj("Torso",M,c,body)
    if highlights.f:highlights.obj("Jewels",G,c,body)
    legs=[]
    arms=[]
    for d in (-1,1):
        p=empty(f"{'Left' if d<0 else 'Right'}_Leg",c,body,(d*.119*a,.005,.845))
        lv=Vox()
        if k=="skeleton":
            lv.bar((0,0,-.01),(d*.022,-.007,-.394),.088,BONE)
            lv.box((d*.019,-.020,-.399),(.118,.115,.118),BONE)
            lv.bar((d*.022,-.009,-.446),(d*.051,0,-.766),.071,BONE)
        else:
            lv.box((d*.015,0,-.188),(.169*a,.180*a,.346),fabric)
            lv.box((d*.021,-.013,-.378),(.163*a,.199*a,.125),trim)
            lv.box((d*.027,0,-.573),(.166*a,.182*a,.298),boot)
            for z in (-.486,-.622):lv.box((d*.028,-.08*a,z),(.146*a,.048,.045),trim)
        lv.box((d*.029,-.061,-.779),(.169*a,.275*a,.133),boot if k!="skeleton" else BONE)
        lv.box((d*.029,-.146*a,-.800),(.157*a,.121*a,.067),trim)
        lv.obj("Greave",M,c,p);legs.append(p)
        p=empty(f"{'Left' if d<0 else 'Right'}_Arm",c,body,(d*.248*a,.016,1.249))
        arm=Vox()
        if k=="skeleton":
            arm.box((d*.018,.015,.014),(.166,.174,.144),IRON)
            arm.bar((0,0,-.03),(d*.031,-.018,-.257),.086,BONE)
            arm.bar((d*.035,-.035,-.29),(d*.037,-.090,-.509),.067,BONE)
            arm.box((d*.040,-.100,-.542),(.098,.103,.119),BONE)
        else:
            arm.box((d*.018,.009,.032),(.192*a,.214*a,.137),trim if not robe else fabric)
            arm.box((d*.018,.012,-.136),(.167*a,.175*a,.235),fabric)
            arm.box((d*.032,-.023,-.344),(.149*a,.162*a,.201),skin if k in ("zombie","troll") else fabric)
            arm.box((d*.033,-.027,-.444),(.168*a,.161*a,.058),trim)
            arm.box((d*.042,-.030,-.532),(.146*a,.151*a,.127),skin)
        if d==1 and k in ("dwarf","knight","zombie","skeleton","troll","veteran","rogue","wizard","necromancer","cultist","priestess"):
            typ={"dwarf":"axe","knight":"sword","zombie":"hook","skeleton":"sword","troll":"club","veteran":"sword",
                 "rogue":"dagger","wizard":"staff","necromancer":"staff","cultist":"dagger","priestess":"staff"}[k]
            held=empty("Held_"+typ,c,p,(.043*a,-.038,-.5))
            w=Vox()
            weapon(w,typ)
            w.obj("Held_Prop",M,c,held,location=(0,0,-.19 if typ!="staff" else -.4))
        if d==-1 and k in ("dwarf","knight","veteran"):
            w=Vox()
            weapon(w,"shield")
            w.obj("Held_Shield",M,c,p,location=(-.06,-.14,-.59))
        if d==1 and k=="elf":
            w=Vox();weapon(w,"bow");w.obj("Held_Bow",M,c,p,location=(0,-.10,-.62))
        arm.obj("Gauntlet",M,c,p);arms.append(p)
    return legs,arms


def weapon(v,k):
    if k in ("sword","dagger","cursed_sword","hook"):
        b=.38 if k=="dagger" else .62
        sharp="8f91a0" if k!="cursed_sword" else "a7699b"
        high="c9c4bf" if k!="cursed_sword" else "d595c9"
        v.box((0,0,.101),(.060,.066,.186),"6e4a42")
        v.box((0,0,.03),(.108,.095,.063),GOLD)
        for i in range(3):v.box((0,-.034,.081+i*.044),(.058,.024,.016),IRON)
        v.box((0,0,.203),(.26 if k!="dagger" else .172,.08,.063),GOLD)
        v.box((0,0,.227+b/2),(.108,.040,b),sharp)
        v.box((0,-.028,.24+b/2),(.040,.019,b-.026),high)
        v.box((.018,0,.236+b),(.079,.039,.084),sharp)
        v.box((.018,0,.302+b),(.044,.036,.056),high)
        if k=="hook":v.box((-.09,0,b+.22),(.19,.064,.13),sharp)
        if k=="cursed_sword":
            for i in range(4):
                v.box((.008 if i%2==0 else -.010,-.041,.338+i*.10),(.049,.009,.039),"d39bc9")
    elif k in ("axe","club","staff"):
        b=.91 if k=="staff" else .74
        shaft=.073 if k!="club" else .108
        v.box((0,0,b/2),(shaft,shaft,b),WOOD)
        if k=="axe":
            for i,w in enumerate((.13,.221,.28,.266,.17)):
                v.box((.07+i*.04,0,b-.14+i*.036),(w,.061,.099),"878d9e")
                v.box((.12+i*.048,-.037,b-.133+i*.036),(w*.66,.025,.063),"b3b0b3")
            v.box((-.021,0,b),(.111,.11,.182),IRON)
        elif k=="club":
            for j in range(4):
                v.box((0,0,b-.28+j*.083),(.143+.045*j,.142+.031*j,.10),("786257","685444","836759","694b53")[j])
            for d in (-1,1):
                v.box((d*.150,.01,b-.03),(.081,.077,.073),IRON)
        else:
            v.box((0,0,b),(.151,.151,.117),GOLD)
            needle(v,(0,0,b+.055),.161,.226,"9f80b2")
    elif k=="shield":
        for j,w in enumerate((.14,.24,.31,.36,.38,.38,.38)):
            z=.040+.065*j
            v.box((0,0,z),(w,.086,.068),IRON)
            v.box((0,-.053,z),(w-.054 if j else .088,.028,.064),("8e5a44","79543d")[j%2])
        v.box((0,-.092,.284),(.142,.075,.142),GOLD)
        v.box((0,-.137,.284),(.073,.029,.074),"d6ab71")
    elif k=="bow":
        for i,x in enumerate((-.084,-.070,-.039,.02,.055,.047,.015,-.041,-.07)):
            z=.08+.093*i
            v.box((x,0,z),(.071,.062,.104),"996448" if i%2 else "744e3d")
        v.bar((-.084,.01,.081),(-.07,.01,.826),.014,"dcba86")
        v.box((.053,-.017,.451),(.085,.061,.139),DARK)
    else:
        raise KeyError(k)


def critter(k,c,body,M,G):
    v=Vox(); h=Vox(); limbs=[]
    if k=="rat":
        v.box((0,.045,.227),(.251,.453,.231),"656172")
        v.box((0,-.020,.290),(.205,.365,.155),"757384")
        v.box((0,-.240,.217),(.216,.206,.191),"746c7c")
        v.box((0,-.369,.184),(.158,.159,.124),"8e818e")
        v.box((0,-.460,.196),(.074,.042,.063),"997886")
        for d in (-1,1):
            v.box((d*.102,-.207,.357),(.107,.077,.119),"716373")
            v.box((d*.101,-.253,.356),(.061,.030,.074),"b4838d")
            h.box((d*.087,-.348,.252),(.029,.033,.028),"f39255")
            for y in (-.142,.177):
                p=empty("Rat_Paw",c,body,(d*.087,y,.128))
                f=Vox()
                f.box((d*.041,0,-.047),(.089,.078,.115),"7a6776")
                f.box((d*.043,-.032,-.096),(.089,.128,.045),"826f7c")
                f.obj("Paw",M,c,p)
                limbs.append(p)
        a=(0,.241,.15)
        for n,b in enumerate(((0,.365,.126),(.067,.491,.092),(.114,.571,.056),(.160,.646,.085),(.205,.745,.112))):
            v.bar(a,b,.055-.007*n,"92717c");a=b
    elif k=="slime":
        r=random.Random(38491)
        layers=[(.845,.71,.12),(.895,.78,.26),(.80,.73,.405),(.661,.603,.54),(.535,.493,.675),(.382,.319,.80)]
        for i,(w,d,z) in enumerate(layers):
            col=("5b7560","5b8064","759b6a","7a9e77","91ae7e","8ca575")[i]
            v.box((.046 if i>3 else 0,0,z),(w,d,.155),col)
            for j in range(5):
                x=r.uniform(-.42,.42)*w
                v.box((x,-d/2-.011,z+r.uniform(-.043,.044)),(.045,.033,.044),r.choice(("91ad78","a7b98a","60886a","b1c297")))
        for x in (-.159,.148):
            v.box((x,-.386,.431),(.135,.065,.141),"3d5a53")
            h.box((x,-.429,.455),(.046,.025,.058),"c7e5a0")
        v.box((0,-.391,.272),(.309,.048,.061),"475c55")
        v.box((-.001,-.417,.277),(.133,.026,.036),"9dab86")
    elif k=="spider":
        v.box((0,.316,.60),(.771,.717,.473),"484258")
        v.box((0,.330,.801),(.658,.609,.230),"54485f")
        for i,(x,y) in enumerate(((-.19,.224),(.175,.335),(0,.475),(-.19,.529),(.19,.142))):
            needle(v,(x,y,.863),.120+.019*(i%3),.15+.04*(i%2),"8f6c9c")
            h.box((x-.013,y-.045,.882),(.034,.030,.089),"b581c8")
        v.box((0,-.210,.506),(.536,.522,.302),"55475c")
        for d in (-1,1):
            for i in range(4):
                y=-.34+i*.19
                p=empty("Spider_Leg",c,body,(d*.232,y,.449+.047*i))
                ax=d*(.41+(.075 if i in (0,3) else .16)); ay=(-.252+i*.141)
                f=Vox()
                f.bar((0,0,0),(ax,ay,.29),.100,"625269")
                f.box((ax,ay,.27),(.112,.111,.116),"81668b")
                f.bar((ax,ay,.28),(ax+d*.170,ay+(-.084+i*.037),-.39),.072,"5d546b")
                f.bar((ax+d*.170,ay+(-.084+i*.037),-.387),(ax+d*.239,ay+(-.129+i*.053),-.423),.061,"413b4f")
                f.obj("Jointed_Leg",M,c,p);limbs.append(p)
            h.box((d*.072,-.485,.557),(.068,.032,.069),"d3a9e4")
            h.box((d*.156,-.477,.544),(.073,.032,.058),"b889cc")
            v.bar((d*.108,-.408,.458),(d*.186,-.570,.397),.083,IRON)
            v.bar((d*.185,-.570,.398),(d*.138,-.645,.312),.067,SHADE)
    v.obj("Carapace" if k=="spider" else "Body",M,c,body)
    if h.f:h.obj("Luminous_Details",G,c,body)
    return limbs, []


def figure(k,c,M,G,animate=True):
    root=empty(k.title(),c)
    body=empty(k.title()+"_Motion",c,root)
    if k in ("rat","slime","spider"):
        legs,arms=critter(k,c,body,M,G)
        base=max(v.co.z+o.location.z for o in c.objects if o.type=="MESH" and o.parent==body for v in o.data.vertices)
    else:
        legs,arms=humanoid(k,c,body,M,G)
        base=max(v.co.z+o.location.z for o in c.objects if o.type=="MESH" and o.parent==body for v in o.data.vertices)
    ratio=HEIGHT[k]/base
    root.scale=(ratio,ratio,ratio)
    if animate:
        h=HEIGHT[k]; drift=.025*h
        motion(body,"idle","location",[(0,(0,0,0)),(12,(0,0,drift)),(28,(0,0,0))])
        motion(body,"walk","location",[(0,(0,0,0)),(5,(0,0,drift*2)),(10,(0,0,0)),(15,(0,0,drift*2)),(20,(0,0,0))])
        motion(body,"attack","location",[(0,(0,0,0)),(5,(0,.07*h,drift*2)),(9,(0,-.24*h,.03*h)),(18,(0,0,0))])
        motion(body,"hurt","rotation_euler",[(0,0),(4,-.17),(13,0)],0)
        motion(body,"death","scale",[(0,(1,1,1)),(7,(1.08,1.08,.82)),(20,(.86,.86,.12)),(28,(.23,.23,.06))])
        if k=="slime":
            motion(body,"idle","scale",[(0,(1,1,1)),(12,(.99,.99,1.052)),(28,(1,1,1))])
            motion(body,"attack","scale",[(0,(1,1,1)),(5,(1.18,1.18,.74)),(9,(.86,1.21,1.31)),(18,(1,1,1))])
        for i,o in enumerate(legs):
            swing=.32*(-1 if i%2 else 1); axis=2 if k=="spider" else 0
            motion(o,"walk","rotation_euler",[(0,swing),(10,-swing),(20,swing)],axis)
        if arms:
            motion(arms[-1],"attack","rotation_euler",[(0,0),(5,-1.62),(9,-.44),(18,0)],0)
    return root


def figures():
    s,M,G=start()
    for i,k in enumerate((*ENEMY,"rat","slime","spider",*HERO)):
        c=collection(k)
        o=figure(k,c,M,G)
        export(c, ("heroes" if k in HERO else "models")+f"/{k}.glb")
        o.location=((i%8)*1.95,(i//8)*2.5,0)
    bpy.ops.wm.save_as_mainfile(compress=True,filepath=str(HOME/"Cinder_Figures.blend"))


ITEMS=("sword","axe","dagger","bow","shield","helmet","chainmail","boots","ring","amulet",
       "potion_health","potion_mana","key","scroll","cursed_sword")

def item_model(k,c,M,G):
    base=empty("Loot_"+k,c)
    v=Vox();g=Vox()
    if k in ("sword","axe","dagger","bow","shield","cursed_sword"):
        weapon(v,k)
    elif k=="helmet":
        for i,(w,d) in enumerate(((.471,.431),(.455,.414),(.407,.379),(.321,.301))):
            v.box((0,.02,.22+i*.071),(w,d,.088),("687488","788194","9097a1","a2a3ae")[i])
        for x in (-.194,.194):
            v.box((x,.03,.175),(.095,.370,.191),IRON)
            v.box((x,-.179,.122),(.097,.050,.201),GOLD)
        v.box((0,-.196,.251),(.472,.064,.073),"b3adad")
        v.box((0,-.21,.174),(.235,.080,.091),HOLE)
        v.box((0,-.258,.168),(.043,.027,.169),"b5aa9a")
    elif k=="chainmail":
        colors=("666e7b","92959b","7c818d")
        for j in range(7):
            z=.10+j*.076
            for i in range(-2-(j>3),3+(j>3)):
                if j>=6 and -1<=i<=1: continue
                x=.095*i
                v.box((x,0,z),(.105,.18,.084),colors[(i+2*j)%3])
                v.box((x,-.103,z),(.048,.031,.040),"aaa4a0")
        for x in (-.276,.276):
            v.box((x,.003,.48),(.143,.201,.105),GOLD)
        v.box((0,-.122,.204),(.489,.03,.048),WOOD)
        v.box((0,-.157,.205),(.075,.035,.086),GOLD)
    elif k=="boots":
        for i,x in enumerate((-.121,.129)):
            y=.068*(i*2-1)
            v.box((x,y,.263),(.202,.208,.234),"6a4846")
            v.box((x,y-.068,.102),(.221,.340,.155),"7d5750")
            v.box((x,y-.074,.033),(.230,.351,.061),"43363d")
            for z in (.19,.25,.325):
                v.box((x,y-.111,z),(.170,.036,.022),GOLD)
            v.box((x,y,.389),(.224,.222,.051),"915e57")
    elif k in ("amulet","ring"):
        if k=="amulet":
            for d in (-1,1):
                for i in range(6):
                    z=.275+i*.052;x=d*(.09+.025*i)
                    v.box((x,.045-.008*i,z),(.055,.042,.058),GOLD)
                v.box((d*.217,.008,.578),(.063,.06,.122),GOLD)
            v.box((0,.005,.617),(.406,.058,.053),GOLD)
        else:
            for t in range(10):
                a=t*math.tau/10;b=(t+1)*math.tau/10
                v.bar((math.cos(a)*.126,0,.159+math.sin(a)*.126),(math.cos(b)*.126,0,.159+math.sin(b)*.126),.046,GOLD)
        z=.229 if k=="amulet" else .323
        for i,w in enumerate((.092,.157,.204,.163,.095)):
            v.box((0,-.052,z-.108+i*.052),(w,.122,.056),GOLD)
            if 0<i<4:
                g.box((0,-.121,z-.108+i*.052),(w*.71,.043,.053),
                      ("5c8da8","8ebacc","6f9bb2")[i-1] if k=="amulet" else ("ae4268","e6778f","b93a57")[i-1])
    elif k in ("potion_health","potion_mana"):
        col="aa4054" if k.endswith("health") else "426da2"
        glow="ed7e86" if k.endswith("health") else "7ca8e5"
        v.box((0,0,.056),(.276,.241,.104),IRON)
        for i,w in enumerate((.293,.318,.305,.240)):
            v.box((0,0,.128+i*.062),(w,w*.7,.066),col)
            v.box((-.085,-w*.355,.137+i*.062),(.046,.026,.056),glow)
        v.box((0,0,.402),(.154,.122,.092),"a1a0a9")
        v.box((0,0,.456),(.174,.156,.061),GOLD)
        v.box((0,0,.498),(.122,.124,.057),"96705c")
        v.box((0,-.114,.221),(.138,.034,.086),"bb9b8e")
        v.box((0,-.136,.222),(.049,.021,.054),col)
    elif k=="key":
        for i in range(8):
            a=i*math.tau/8;b=(i+1)*math.tau/8
            v.bar((math.cos(a)*.128,0,.535+math.sin(a)*.128),
                  (math.cos(b)*.128,0,.535+math.sin(b)*.128),.065,GOLD)
        v.box((0,0,.239),(.074,.073,.400),GOLD)
        for i,w in enumerate((.198,.138,.169)):
            v.box((w/2-.022,0,.052+.062*i),(w,.072,.062),GOLD)
        v.box((0,-.046,.335),(.054,.029,.045),"d1b782")
    elif k=="scroll":
        for y in (-.097,.097):
            v.box((0,y,.178),(.297,.116,.312),"ad8d65")
            v.box((0,y-.047,.305),(.328,.063,.078),"caaf85")
            v.box((0,y-.044,.034),(.333,.068,.076),"b59a79")
        v.box((0,-.166,.177),(.323,.039,.049),"8a4c55")
        v.box((-.062,-.203,.177),(.091,.054,.084),"a24352")
        v.box((-.073,-.238,.182),(.034,.024,.038),GOLD)
    if v.f:v.obj("Pigment",M,c,base)
    if g.f:g.obj("Shine",G,c,base)
    return base


def portrait_and_item_scene_setup(s,w):
    setup_render(s,w,w,True,36)
    s.view_settings.view_transform='Standard'
    lighting(s,(-3,-4.5,4.2),(0,0,.65),energy=260,color=(1,.72,.51),size=3.1)
    lighting(s,(3,-1,3.8),(0,0,.65),energy=180,color=(.55,.67,1),size=2.2,name="Cool Fill")
    lighting(s,(-2,3.5,3.7),(0,0,.65),energy=250,color=(.73,.69,1),size=1.6,name="Rim")


def show_collection(all_c, only):
    for c in all_c: c.hide_render=(c!=only)


def aim(cam,loc,target,scale):
    cam.location=loc
    cam.rotation_euler=(Vector(target)-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.ortho_scale=scale


def frame_subject(s,cam,c,margin=.10,min_z=None):
    """Fit the color silhouette without clipping pickups or hats in square UI crops."""
    bpy.context.view_layer.update()
    points=[]
    for o in c.all_objects:
        if o.type!="MESH" or o.name.startswith("Held") or (o.parent and o.parent.name.startswith("Held")):
            continue
        for v in o.data.vertices:
            w=o.matrix_world@v.co
            if min_z is None or w.z>=min_z:
                points.append(world_to_camera_view(s,cam,w))
    if not points: return
    lowx=min(v.x for v in points);highx=max(v.x for v in points)
    lowy=min(v.y for v in points);highy=max(v.y for v in points)
    span=max(highx-lowx,highy-lowy)
    local=Vector((((lowx+highx)/2-.5)*cam.data.ortho_scale,((lowy+highy)/2-.5)*cam.data.ortho_scale,0))
    cam.location+=cam.rotation_euler.to_quaternion() @ local
    cam.data.ortho_scale*=span/(1-2*margin)


def loot():
    s,M,G=start()
    inputs=[]
    for i,k in enumerate(ITEMS):
        c=collection(k)
        o=item_model(k,c,M,G)
        export(c,f"items/models/{k}.glb")
        heights=[v.co.z for ob in c.objects if ob.type=="MESH" for v in ob.data.vertices]
        inputs.append((k,c,o,max(heights)))
    portrait_and_item_scene_setup(s,96)
    cam=camera(s,(-2,-5,2.1),(0,0,.4),1.2)
    for k,c,o,h in inputs:
        show_collection([j[1] for j in inputs],c)
        target=(0,0,.5*h)
        aim(cam,(-1.5,-4.50,1.67),target,max(h*.1+.52,h*1.12))
        if k in {"sword","dagger","cursed_sword","axe","bow"}:
            o.rotation_euler[1]=math.radians(26)
            o.location.x=-.19*h
        frame_subject(s,cam,c,.115)
        render(s,ASSETS/"items"/f"{k}.png")
        o.rotation_euler[1]=0;o.location.x=0
    for i,(_,c,o,h) in enumerate(inputs):
        c.hide_render=False
        o.location=((i%5)*1.12,(i//5)*1.13,0)
    aim(cam,(6,-9,8),(2.2,1.2,.35),7)
    s.render.resolution_x=960;s.render.resolution_y=720;s.render.film_transparent=False
    s.render.filepath="//Cinder_Relics.png"
    bpy.ops.wm.save_as_mainfile(compress=True,filepath=str(HOME/"Cinder_Relics.blend"))


def portraits():
    s,M,G=start()
    sources=[]
    for k in HERO:
        c=collection(k);o=figure(k,c,M,G,False)
        sources.append((k,c,o,HEIGHT[k]))
    portrait_and_item_scene_setup(s,128)
    cam=camera(s,(-1,-5,2.1),(0,0,.4),1.2)
    for k,c,o,h in sources:
        show_collection([j[1] for j in sources],c)
        # Eye-height profile, with shoulders and headgear inside frame.
        a=h*(.77 if k=="wizard" else .80)
        aim(cam,(-.76,-4.6,a+.25),(0,0,a),(.83 if k=="wizard" else .73))
        frame_subject(s,cam,c,.080,h*.68)
        render(s,ASSETS/"portraits"/f"{k}.png")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0


def import_asset(rel, at, yaw=0, size=1, parent=None):
    before=set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS/rel))
    born=set(bpy.data.objects)-before
    container=empty(Path(rel).stem+" / Instance",bpy.context.scene.collection,parent,at)
    container.rotation_euler.z=yaw
    container.scale=(size,size,size)
    for o in born:
        if not o.parent:o.parent=container
        if o.animation_data:o.animation_data_clear()
    return container


def showroom():
    s,M,G=start()
    setup_render(s,900,570,False,88)
    s.view_settings.exposure=.35
    for y in (-2,0,2,4,6):
        for x in (-2,0,2):
            category="Cobble" if y<=2 else "Bones"
            v=floor(category,SEED+int(y*199+x*293))
            v.obj(f"Floor_{x}_{y}",M,s.collection,location=(x,y,0))
            v=floor("Stone" if y<4 else "Beams",SEED+int(y*39+x*11),True)
            v.obj(f"Ceiling_{x}_{y}",M,s.collection,location=(x,y,2))
        if y!=2:
            for x in (-3,3):
                w=wall("MossBrick" if x<0 else ("Skulls" if y>=4 else "Brick"),SEED+x*132+y)
                o=w.obj(f"Wall_{x}_{y}",M,s.collection,location=(x,y,0))
                o.rotation_euler.z=math.pi/2 if x<0 else -math.pi/2
        else:
            w=wall("Cave",SEED+12); o=w.obj("Cave_Wall",M,s.collection,location=(3,y,0));o.rotation_euler.z=-math.pi/2
    for x,f in ((-2,"Skulls"),(0,"Cursed"),(2,"Skulls")):
        w=wall(f,SEED+x*149)
        w.obj(f"Wall_End_{x}",M,s.collection,location=(x,7,0))
    for x in (-.99,.99):
        for y in (2.91,5.08):
            corner().obj("Arch_Post",M,s.collection,location=(x,y,0))
            head=Vox()
            head.box((0,0,0),(.42,.43,.115),"7b697a")
            head.obj("Arch_Capital",M,s.collection,location=(x,y,1.81))
    extra=Vox()
    extra.box((0,0,1.92),(2.01,.26,.16),"685964")
    extra.box((0,-.136,1.92),(1.96,.044,.045),"9d7768")
    extra.obj("Arch_Lintel",M,s.collection,location=(0,2.91,0))
    import_asset("props/models/chest.glb",(-.98,.70,.02),yaw=.26)
    import_asset("props/models/lever.glb",(2.89,1.26,.91),yaw=-math.pi/2)
    import_asset("props/models/plate.glb",(.34,2.14,.017))
    import_asset("props/models/portcullis.glb",(.03,5.83,0),yaw=0)
    import_asset("models/skeleton.glb",(.60,3.64,.017),yaw=-.19)
    import_asset("models/rat.glb",(-.63,1.76,.020),yaw=.27)
    for x,y,z,d,t in ((-2.85,.66,.82,math.pi/2,"torch"),(2.85,2.66,.84,-math.pi/2,"torch"),
                      (-2.85,4.3,.75,math.pi/2,"torch"),(.68,6.70,.69,0,"torch_cursed")):
        import_asset(f"props/models/{t}.glb",(x,y,z),yaw=d)
        normal=(math.sin(d),-math.cos(d),0)
        q=(x+.39*normal[0],y+.39*normal[1],z+.85)
        lighting(s,q,None,type="POINT",energy=63 if t=="torch" else 60,
                 color=(1,.36,.15) if t=="torch" else (.49,.12,1),size=.24,name=t)
    lighting(s,(-1.3,-1.7,1.48),None,type="POINT",energy=23,color=(1,.60,.34),size=.37,name="Player bounce")
    lighting(s,(1.6,3.0,1.72),None,type="POINT",energy=27,color=(.37,.49,1),size=.38,name="Blue edge")
    lighting(s,(-1.25,2.25,1.57),None,type="POINT",energy=34,color=(.88,.43,.23),size=.40,name="Warm midtone")
    lighting(s,(-.1,4.4,1.60),None,type="POINT",energy=25,color=(.44,.37,.71),size=.45,name="Cool backlight")
    cam=camera(s,(-.36,-1.89,1.31),(.28,3.35,.92))
    cam.data.lens=25
    s.camera=cam
    s.render.image_settings.file_format='JPEG'
    s.render.image_settings.quality=91
    s.render.filepath="//Cinder_Lighting_Study.jpg"
    bpy.ops.wm.save_as_mainfile(compress=True,filepath=str(HOME/"Cinder_Lighting_Study.blend"))
    render(s,HOME/"Cinder_Lighting_Study.jpg")


if __name__=="__main__":
    if MODE in ("all","architecture"):architecture()
    if MODE in ("all","props"):props()
    if MODE in ("all","figures"):figures()
    if MODE in ("all","loot"):loot()
    if MODE in ("all","portraits"):portraits()
    if MODE in ("all","showcase"):showroom()
