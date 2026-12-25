#!/usr/bin/env python3
"""Build public/tracks/<id>/ (map.json + 28 sector files) from a GeoPackage + tools/maps/<id>.json."""
import json,math,heapq,sys,random,sqlite3,os
sys.path.insert(0,os.path.dirname(__file__))
from gpkg import parse
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
mid=sys.argv[1] if len(sys.argv)>1 else 'macau'
cfg=json.load(open(f'{ROOT}/tools/maps/{mid}.json'))
db=sqlite3.connect(sys.argv[2] if len(sys.argv)>2 else f'{ROOT}/data/{mid}/{mid}.gpkg')
random.seed(7)
LO,LA=cfg['routed'][0]['p'];K=111320*math.cos(math.radians(LA))
def M(p):return ((p[0]-LO)*K,(p[1]-LA)*110740)   # east, north
def dist(a,b):return math.hypot(a[0]-b[0],a[1]-b[1])
# ---- road graph
roads=db.execute("select fclass,geom,bridge from gis_osm_roads_free").fetchall()
adj={}
for f,g,br in roads:
    if f in('footway','steps','pedestrian','cycleway','path'):continue
    for l in parse(g):
        q=[(round(x,6),round(y,6)) for x,y in l]
        for a,b in zip(q,q[1:]):
            d=dist(M(a),M(b));adj.setdefault(a,{})[b]=d;adj.setdefault(b,{})[a]=d
def near(p):
    q=M(p);return min(adj,key=lambda n:dist(M(n),q))
def path(a,b,used):
    Q=[(0,a)];D={a:0};P={}
    while Q:
        d,u=heapq.heappop(Q)
        if u==b:break
        for v,w in adj[u].items():
            nd=d+w*(4 if frozenset((u,v)) in used else 1)
            if nd<D.get(v,1e18):D[v]=nd;P[v]=u;heapq.heappush(Q,(nd,v))
    r=[b]
    while r[-1]!=a:r.append(P[r[-1]])
    return r[::-1]
pts=[];keys=[]   # keys: (index into pts, keyframe)
def routed(kf):
    used=set()
    nodes=[near(k['p']) for k in kf]
    for k,a,b in zip(kf,nodes,nodes[1:]):
        keys.append((len(pts),k))
        s=path(a,b,used)
        for x,y in zip(s,s[1:]):used.add(frozenset((x,y)))
        pts.extend(M(p) for p in s[:-1])
routed(cfg['routed']);routed(cfg['routed2'])
for k in cfg['traced']:
    keys.append((len(pts),k));pts.append(M(k['p']))
# ---- arc length, resample
n=len(pts);acc=[0]
for i in range(n):acc.append(acc[-1]+dist(pts[i],pts[(i+1)%n]))
raw=acc[-1];N=int(raw/3)
def interp(s,arr_s,vals):
    for i in range(len(arr_s)-1):
        if arr_s[i]<=s<=arr_s[i+1]:
            t=(s-arr_s[i])/max(1e-9,arr_s[i+1]-arr_s[i]);return vals[i]+(vals[i+1]-vals[i])*t
    return vals[-1]
ks=[acc[i] for i,_ in keys]+[raw]
ev=[k['ele'] for _,k in keys];ev.append(ev[0]);wv=[k['w'] for _,k in keys];wv.append(wv[0])
P=[];E=[];W=[]
for i in range(N):
    s=raw*i/N
    j=max(k for k in range(n) if acc[k]<=s)
    t=(s-acc[j])/max(1e-9,acc[j+1]-acc[j]);a,b=pts[j],pts[(j+1)%n]
    P.append([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);E.append(interp(s,ks,ev));W.append(interp(s,ks,wv))
def smooth(v,it,r=1):
    for _ in range(it):v=[sum(v[(i+d)%len(v)] for d in range(-r,r+1))/(2*r+1) for i in range(len(v))]
    return v
def smoothP(P,it):
    for _ in range(it):
        P=[[P[i][k]*.5+(P[i-1][k]+P[(i+1)%N][k])*.25 for k in (0,1)] for i in range(N)]
    return P
P=smoothP(P,10)
# separate folded-back legs (hairpins) and keep a minimum corner radius
for it in range(260):
    moved=0
    for i in range(N):
        for j in range(i+1,N):
            gap=min(j-i,N-(j-i))
            if gap<14: continue
            dx=P[j][0]-P[i][0];dy=P[j][1]-P[i][1]
            if abs(dx)>16 or abs(dy)>16: continue
            d=math.hypot(dx,dy);need=(W[i]+W[j])/2+2.2
            if d<need and d>0.01:
                push=(need-d)*0.12;ux,uy=dx/d,dy/d
                P[i][0]-=ux*push;P[i][1]-=uy*push;P[j][0]+=ux*push;P[j][1]+=uy*push;moved+=1
    for i in range(N):
        a,b,c=P[i-3],P[i],P[(i+3)%N]
        v1=(b[0]-a[0],b[1]-a[1]);v2=(c[0]-b[0],c[1]-b[1])
        ang=abs(math.atan2(v1[0]*v2[1]-v1[1]*v2[0],v1[0]*v2[0]+v1[1]*v2[1]))
        if ang/9>1/11.0:
            for d in range(-2,3):
                q=(i+d)%N
                P[q]=[P[q][k]*.6+(P[q-1][k]+P[(q+1)%N][k])*.2 for k in (0,1)];moved+=1
    if not moved:break
P=smoothP(P,3);E=smooth(E,12,4);W=smooth(W,8,3)
length=sum(dist(P[i],P[(i+1)%N]) for i in range(N))
scale=cfg['lengthM']/length
# start line rotation
st=M(cfg['start']);i0=min(range(N),key=lambda i:dist(P[i],st))
P=P[i0:]+P[:i0];E=E[i0:]+E[:i0];W=W[i0:]+W[:i0]
cx=sum(p[0] for p in P)/N;cy=sum(p[1] for p in P)/N
def T(e_n):return ((e_n[0]-cx)*scale,-(e_n[1]-cy)*scale)   # world x, z
TP=[T(p) for p in P]
names=[]
for idx,k in keys:
    if k['name']:
        q=pts[idx];i=min(range(N),key=lambda i:dist(P[i],q));names.append([i,k['name']])
names.sort()
# ---- spatial helpers
G={}
for i,(x,z) in enumerate(TP):G.setdefault((int(x//40),int(z//40)),[]).append(i)
def nearest(x,z,r):
    best=(1e9,-1);c=int(r//40)+1
    gx,gz=int(x//40),int(z//40)
    for a in range(gx-c,gx+c+1):
        for b in range(gz-c,gz+c+1):
            for i in G.get((a,b),()):
                d=math.hypot(TP[i][0]-x,TP[i][1]-z)
                if d<best[0]:best=(d,i)
    return best
def poly_table(t):
    for row in db.execute(f"select fclass,name,geom from {t}"):
        g=parse(row[2])
        if g and g[0]: yield row[0],row[1],[T(M(p)) for p in g[0]]
def area(r):return abs(sum(r[i-1][0]*r[i][1]-r[i][0]*r[i-1][1] for i in range(len(r))))/2
def inside(x,z,r):
    c=False
    for i in range(len(r)):
        ax,az=r[i-1];bx,bz=r[i]
        if (az>z)!=(bz>z) and x<(bx-ax)*(z-az)/(bz-az)+ax:c=not c
    return c
def simplify(r,tol):
    if len(r)>1 and r[0]==r[-1]:r=r[:-1]
    out=[r[0]]
    for i in range(1,len(r)):
        if dist(r[i],out[-1])>tol:out.append(r[i])
    return out
xs=[p[0] for p in TP];zs=[p[1] for p in TP]
# ---- buildings
near_b=[];far_b=[];occupied=[]
LM={k:T(M(v)) for k,v in cfg['landmarks'].items()}
from shapely.geometry import Polygon
claimed = {}
def claim(poly):
    # first (largest) footprint wins; any footprint that overlaps it is dropped, so walls never intersect
    x0, z0, x1, z1 = poly.bounds
    cells = [(i, j) for i in range(int(x0 // 25), int(x1 // 25) + 1) for j in range(int(z0 // 25), int(z1 // 25) + 1)]
    for c in cells:
        for q in claimed.get(c, ()):
            if poly.intersection(q).area > 0.5: return True
    for c in cells: claimed.setdefault(c, []).append(poly)
    return False
for f,nm,ring in sorted(poly_table('gis_osm_buildings_a_free'), key=lambda r: -area(simplify(r[2], 1.6))):
    ring=simplify(ring,1.6)
    if len(ring)<3:continue
    a=area(ring)
    if a<25:continue
    mx=sum(p[0] for p in ring)/len(ring);mz=sum(p[1] for p in ring)/len(ring)
    d,i=nearest(mx,mz,1100)
    if i<0 or d>1100:continue
    occupied.append((mx,mz))
    if any(math.hypot(mx-LM[k][0],mz-LM[k][1])<r for k,r in (('grandLisboa',55),('lighthouse',25))):continue
    if d<120:
        bad=False
        for k in range(len(ring)):
            ax,az=ring[k-1];bx,bz=ring[k];L=max(1,int(math.hypot(bx-ax,bz-az)/3))
            for t in range(L+1):
                x=ax+(bx-ax)*t/L;z=az+(bz-az)*t/L
                dd,j=nearest(x,z,30)
                if j>=0 and dd<W[j]/2+5.5:bad=True;break
            if bad:break
        if bad or any(inside(TP[j][0],TP[j][1],ring) for j in range(0,N,2)):continue
    poly = Polygon(ring)
    if not poly.is_valid: poly = poly.buffer(0)
    if claim(poly): continue
    r=random.random()
    if a<90:h=7+r*9
    elif a<400:h=12+r*22
    elif a<1500:h=18+r*30 if r<.8 else 45+r*30
    elif a<5000:h=14+r*16 if r<.6 else 55+r*55
    else:h=12+r*14
    for k,hh,rad in (('sands',48,110),('wynn',90,90),('mgm',120,90)):
        if math.hypot(mx-LM[k][0],mz-LM[k][1])<rad and a>1200:h=hh
    if d<22:h=min(h,30)
    flat=[round(v,2) for p in ring for v in p]
    if d<330:near_b.append([round(h,1),flat])
    else:
        if a<140 and random.random()<.55:continue
        far_b.append([round(h,1),flat])
# ---- water / parks
water=[];parks=[]
for f,nm,r in poly_table('gis_osm_water_a_free'):
    r=simplify(r,4)
    if len(r)>2 and area(r)>300 and any(nearest(x,z,700)[0]<700 for x,z in r[::max(1,len(r)//40)]):water.append(r)
for t,ok in (('gis_osm_landuse_a_free',('forest','park','grass','recreation_ground','scrub','meadow','cemetery')),('gis_osm_natural_a_free',('wood',))):
    for f,nm,r in poly_table(t):
        if f in ok:
            r=simplify(r,4)
            if len(r)>2 and area(r)>150:parks.append(r)
# ---- land mask + terrain
CELL=9
x0=min(xs)-650;x1=max(xs)+650;z0=min(zs)-650;z1=max(zs)+650
nx=int((x1-x0)/CELL)+1;nz=int((z1-z0)/CELL)+1
land=[bytearray(nx) for _ in range(nz)]
def stamp(x,z,r):
    for j in range(max(0,int((z-r-z0)/CELL)),min(nz,int((z+r-z0)/CELL)+1)):
        for i in range(max(0,int((x-r-x0)/CELL)),min(nx,int((x+r-x0)/CELL)+1)):
            if (x0+i*CELL-x)**2+(z0+j*CELL-z)**2<=r*r:land[j][i]=1
for x,z in occupied:stamp(x,z,48)
ground_roads=[]
for f,g,br in roads:
    for l in parse(g):
        l=[T(M(p)) for p in l]
        if br=='T':continue
        for a,b in zip(l,l[1:]):
            L=int(dist(a,b)/20)+1
            for t in range(L+1):stamp(a[0]+(b[0]-a[0])*t/L,a[1]+(b[1]-a[1])*t/L,28)
        if f not in('footway','steps','path','cycleway','pedestrian','service') and any(30<nearest(x,z,450)[0]<450 for x,z in l[::3] or l):
            ground_roads.append(l)
for r in parks:
    bx=[p[0] for p in r];bz=[p[1] for p in r]
    for j in range(max(0,int((min(bz)-z0)/CELL)),min(nz,int((max(bz)-z0)/CELL)+1)):
        for i in range(max(0,int((min(bx)-x0)/CELL)),min(nx,int((max(bx)-x0)/CELL)+1)):
            if inside(x0+i*CELL,z0+j*CELL,r):land[j][i]=1
wet=[bytearray(nx) for _ in range(nz)]
for r in water:
    bx=[p[0] for p in r];bz=[p[1] for p in r]
    for j in range(max(0,int((min(bz)-z0)/CELL)),min(nz,int((max(bz)-z0)/CELL)+1)):
        for i in range(max(0,int((min(bx)-x0)/CELL)),min(nx,int((max(bx)-x0)/CELL)+1)):
            if inside(x0+i*CELL,z0+j*CELL,r):wet[j][i]=1
sx,sz=T(M(cfg['summit']['p']));SH=cfg['summit']['height']
def ss(t):t=max(0,min(1,t));return t*t*(3-2*t)
height=[]
for j in range(nz):
    for i in range(nx):
        x=x0+i*CELL;z=z0+j*CELL
        hill=3+(SH-3)*math.exp(-(((x-sx)/230)**2+((z-sz)/230)**2)**1.3)
        d,k=nearest(x,z,130)
        if not land[j][i] and not(k>=0 and d<30):h=-3.0
        elif wet[j][i] and not(k>=0 and d<16):h=-3.0
        else:h=hill
        if k>=0 and d<110:
            h=E[k]+(max(h,-3)-E[k])*ss((d-22)/75) if h>-2.9 or d<30 else h
        # never let terrain poke through the road
        c=int(34//40)+1;gx,gz=int(x//40),int(z//40)
        lim=None
        for a in range(gx-c,gx+c+1):
            for b in range(gz-c,gz+c+1):
                for q in G.get((a,b),()):
                    dd=math.hypot(TP[q][0]-x,TP[q][1]-z)
                    if dd<W[q]/2+CELL*1.5 and (lim is None or E[q]<lim):lim=E[q]
        if lim is not None:h=min(h,lim-0.7)
        height.append(round(h,1))
# ---- trees
trees=[]
def try_tree(x,z,kind):
    d,k=nearest(x,z,30)
    if k>=0 and d<W[k]/2+5:return
    trees.extend([round(x,1),round(z,1),kind,round(random.uniform(.75,1.35),2)])
occ_grid={}
for h,f in near_b:
    mx=sum(f[0::2])/(len(f)//2);mz=sum(f[1::2])/(len(f)//2);occ_grid.setdefault((int(mx//20),int(mz//20)),1)
for r in parks:
    bx=[p[0] for p in r];bz=[p[1] for p in r]
    for _ in range(int(area(r)/110)):
        x=random.uniform(min(bx),max(bx));z=random.uniform(min(bz),max(bz))
        if inside(x,z,r) and nearest(x,z,520)[0]<520:try_tree(x,z,0)
for _ in range(5200):   # Guia hill canopy
    x=sx+random.gauss(0,120);z=sz+random.gauss(0,120)
    if (int(x//20),int(z//20)) not in occ_grid:try_tree(x,z,0)
for i in range(0,N,7):   # boulevard palms
    if E[i]<6.5:
        a,b=TP[i],TP[(i+1)%N];dx,dz=b[0]-a[0],b[1]-a[1];L=math.hypot(dx,dz) or 1
        for s in (-1,1):
            x=a[0]-dz/L*s*(W[i]/2+9);z=a[1]+dx/L*s*(W[i]/2+9)
            if (int(x//20),int(z//20)) not in occ_grid:try_tree(x,z,1)
bridges=[]
for f,g,br in roads:
    if br=='T':
        for l in parse(g):
            l=[T(M(p)) for p in l]
            if sum(dist(a,b) for a,b in zip(l,l[1:]))>250 and all(nearest(x,z,60)[0]>60 for x,z in l):
                bridges.append([round(v,1) for p in l[::1] for v in p])
out={"id":cfg['id'],"name":cfg['name'],"city":cfg['city'],
 "track":[[round(TP[i][0],2),round(E[i],2),round(TP[i][1],2),round(W[i],2)] for i in range(N)],
 "sections":names,"near":near_b,"far":far_b,
 "water":[[round(v,1) for p in r for v in p] for r in water],
 "roads":[[round(v,1) for p in l for v in p] for l in ground_roads],
 "terrain":{"x0":round(x0,1),"z0":round(z0,1),"cell":CELL,"nx":nx,"nz":nz,"h":height},
 "trees":trees,"bridges":bridges,"landmarks":{k:[round(v[0],1),round(v[1],1)] for k,v in LM.items()}}
os.makedirs(f'{ROOT}/public/tracks/{mid}',exist_ok=True)
# ---- split into sectors: contiguous runs of the centreline plus the scenery nearest to each run
SECTORS=28
sector_of=lambda i:min(SECTORS-1,i*SECTORS//N)
secs=[{"track":[],"near":[],"far":[],"roads":[],"trees":[]} for _ in range(SECTORS)]
for i,p in enumerate(out.pop('track')):secs[sector_of(i)]['track'].append(p)
def home(x,z):
    return sector_of(min(range(N),key=lambda i:(TP[i][0]-x)**2+(TP[i][1]-z)**2))
for k in ('near','far'):
    for b in out.pop(k):
        f=b[1];n=len(f)//2
        secs[home(sum(f[0::2])/n,sum(f[1::2])/n)][k].append(b)
for r in out.pop('roads'):secs[home(r[0],r[1])]['roads'].append(r)
tr=out.pop('trees')
for i in range(0,len(tr),4):secs[home(tr[i],tr[i+1])]['trees'].extend(tr[i:i+4])
out['sectors']=SECTORS
os.makedirs(f'{ROOT}/public/tracks/{mid}/sectors',exist_ok=True)
for i,s in enumerate(secs):
    json.dump(s,open(f'{ROOT}/public/tracks/{mid}/sectors/sector_{i:02d}.json','w'),separators=(',',':'))
json.dump(out,open(f'{ROOT}/public/tracks/{mid}/map.json','w'),separators=(',',':'))
L=sum(math.dist(TP[i],TP[(i+1)%N]) for i in range(N))
mins=min(math.dist(TP[i],TP[j]) for i in range(N) for j in range(i+1,N) if min(j-i,N-j+i)>16)
print('len',L,'N',N,'near',len(near_b),'far',len(far_b),'trees',len(tr)//4,'water',len(water),'bridges',len(bridges),'minsep',mins,os.path.getsize(f'{ROOT}/public/tracks/{mid}/map.json'))
from PIL import Image,ImageDraw
im=Image.new('RGB',(nx,nz));
im.putdata([(30,60,120) if h<-2.9 else (int(60+h*2),int(110+h),60) for h in height]);im=im.resize((nx*4,nz*4),0);d=ImageDraw.Draw(im)
Q=lambda x,z:((x-x0)/CELL*4,(z-z0)/CELL*4)
for h,f in near_b:d.polygon([Q(f[i],f[i+1]) for i in range(0,len(f),2)],fill=(210,200,180))
d.line([Q(*p) for p in TP+TP[:1]],fill=(255,255,255),width=5);d.ellipse([*[v-9 for v in Q(*TP[0])],*[v+9 for v in Q(*TP[0])]],fill=(255,0,0))
im.save(os.environ.get('PREVIEW','/dev/null') if os.environ.get('PREVIEW') else 'map_preview.png')
