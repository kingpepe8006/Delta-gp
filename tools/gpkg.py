import sqlite3,struct
def parse(b):
    flags=b[3]; env=(flags>>1)&7; off=8+[0,32,48,48,64][env]
    def geom(o):
        le=b[o]; e='<' if le else '>'; t=struct.unpack_from(e+'I',b,o+1)[0]%1000; o+=5
        def pts(o):
            n=struct.unpack_from(e+'I',b,o)[0];o+=4
            a=struct.unpack_from(e+'%dd'%(2*n),b,o)
            return [(a[i],a[i+1]) for i in range(0,2*n,2)],o+16*n
        if t==1: return [[struct.unpack_from(e+'dd',b,o)]],o+16
        if t==2: p,o=pts(o); return [p],o
        if t==3:
            n=struct.unpack_from(e+'I',b,o)[0];o+=4;r=[]
            for i in range(n): p,o=pts(o); r.append(p)
            return r,o
        n=struct.unpack_from(e+'I',b,o)[0];o+=4;r=[]
        for i in range(n):
            g,o=geom(o); r+=g
        return r,o
    return geom(off)[0]
