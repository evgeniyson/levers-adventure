"""Verify Cinder Atlas geometry, packaged contents and PNG dimensions from the repo."""
import json
from pathlib import Path
import math
import re
import struct
import zlib

ROOT=Path(__file__).resolve().parent.parent/"assets"
WALL=('Brick','MossBrick','Skulls','Cave','Mine','Cursed')
FLOOR=('Cobble','Bones','Dirt','Cave','Cursed')
CEIL=('Stone','Beams')
PROPS={
    'door': {'open'},'portcullis': {'open'},'chest': {'open'},'lever': {'pull'},'torch': {'flicker'},
    'torch_cursed': {'flicker'},'button': {'press'},'plate': {'press'},'spikes': {'strike'},'stairs': set(),
}
PIVOTS={
    'door':'Door_Hinge','portcullis':'Portcullis_Lift','chest':'Chest_Lid_Pivot',
    'lever':'Lever_Handle_Pivot','torch':'Torch_Flame','torch_cursed':'Torch_Flame',
    'button':'Button_Press','plate':'Plate_Press','spikes':'Spike_Rack',
}
MONSTERS=('cultist','zombie','skeleton','troll','succubus','rat','slime','spider')
HEROES=('dwarf','knight','elf','wizard','rogue','veteran','necromancer','priestess')
ITEMS=('sword','axe','dagger','bow','shield','helmet','chainmail','boots','ring','amulet',
       'potion_health','potion_mana','key','scroll','cursed_sword')

def scan(path,animations=None):
    raw=path.read_bytes()
    magic,version,length,jlen,jtype=struct.unpack_from('<4sIII4s',raw)
    assert (magic,version,length,jtype)==(b'glTF',2,len(raw),b'JSON'),path
    model=json.loads(raw[20:20+jlen])
    access=model['accessors']
    assert all('uri' not in x for x in model.get('buffers',[])),path
    assert all('uri' not in x for x in model.get('images',[])),path
    total=0
    mins = [float("inf")]*3
    maxs = [-float("inf")]*3
    for m in model['meshes']:
        for p in m['primitives']:
            a=p['attributes']
            assert 'COLOR_0' in a and 'NORMAL' in a and 'POSITION' in a,path
            count=access[p['indices']]['count']
            total+=count//3
            assert p.get('mode',4)==4 and count%3==0,path
            geo=access[a['POSITION']]
            mins=[min(v,w) for v,w in zip(mins,geo['min'])]
            maxs=[max(v,w) for v,w in zip(maxs,geo['max'])]
            assert all(math.isfinite(x) for x in geo['min']+geo['max']),path
    clips={x['name'] for x in model.get('animations',())}
    if animations is not None:assert animations==clips,(path,animations,clips)
    return total,mins,maxs,model

def approx(actual,target):
    return abs(actual-target)<.00015

def png(path,side):
    data=path.read_bytes()
    assert data[:8]==b'\x89PNG\r\n\x1a\n',path
    w,h,bit,color=struct.unpack_from('>2IBB',data,16)
    assert (w,h,bit,color)==(side,side,8,6),(path,w,h,bit,color)
    i=8; chunks=set()
    while i<len(data):
        n,k=struct.unpack_from('>I4s',data,i)
        checksum=struct.unpack_from('>I',data,i+8+n)[0]
        assert zlib.crc32(data[i+4:i+8+n])==checksum,path
        chunks.add(k);i+=n+12
    assert i==len(data) and {b'IHDR',b'IDAT',b'IEND'}<=chunks,path

def verify():
    stat={}
    for prefix,families in (('Wall',WALL),('Floor',FLOOR),('Ceil',CEIL)):
        tris=[]
        for f in families:
            raw=set()
            for v in 'ABC':
                p=ROOT/f'env/modules/{prefix}_{f}_{v}.glb'
                n,y,z,model=scan(p,set())
                tris.append(n);raw.add(p.read_bytes())
                assert model['nodes'][0]['name']==p.stem and len(model['meshes'])==1,p
                assert approx(y[0],-1) and approx(z[0],1),p
                if prefix=='Wall':
                    assert approx(y[1],0) and approx(z[1],2) and y[2]>=-.3001 and .001<z[2]<=.0801,(p,y,z)
                    assert n<=400,(p,n)
                else:
                    assert approx(y[2],-1) and approx(z[2],1),(p,y,z)
                    assert n<=120,(p,n)
                    if prefix=='Floor':assert approx(y[1],-.07) and .006<z[1]<=.0401,(p,y,z)
                    else:assert approx(z[1],.07) and y[1]<-.006,(p,y,z)
            assert len(raw)==3,(prefix,f)
        stat[prefix]=(len(tris),min(tris),max(tris))
    n,mn,mx,_=scan(ROOT/'env/modules/Corner_Stone_A.glb',set())
    assert all(approx(x,y) for x,y in zip(mn,[-.15,0,-.15])) and all(approx(x,y) for x,y in zip(mx,[.15,2,.15])),(mn,mx)
    stat['Corner']=(1,n,n)
    for k,clips in PROPS.items():
        n,y,z,model=scan(ROOT/f'props/models/{k}.glb',clips)
        if k in PIVOTS:
            names={x['name'] for x in model['nodes']}
            assert any(n==PIVOTS[k] or re.fullmatch(re.escape(PIVOTS[k])+r'\.\d+',n) for n in names),(k,names)
            active=[s for a in model['animations'] for s in a['samplers']]
            assert all(model['accessors'][x['input']]['max'][0]>.24 for x in active),k
    for label,folder,keys in (('Enemies','models',MONSTERS),('Heroes','heroes',HEROES),('Items','items/models',ITEMS)):
        tris=[scan(ROOT/f'{folder}/{k}.glb',set() if label=='Items' else {'idle','walk','attack','hurt','death'})[0] for k in keys]
        stat[label]=(len(tris),min(tris),max(tris))
    for k in ITEMS:png(ROOT/f'items/{k}.png',96)
    for k in HEROES:png(ROOT/f'portraits/{k}.png',128)
    for name,(count,least,most) in stat.items():print(f'{name:<9} {count:>2} file(s), {least:>4}–{most:<4} tris per asset')
    print(f'{len(PROPS)} fixtures, all named pivots/clips, and {len(ITEMS)+len(HEROES)} RGBA renders verified.')

if __name__=='__main__':verify()
