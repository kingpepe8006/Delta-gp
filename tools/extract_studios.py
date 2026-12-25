# Afterwards run `node tools/prune_vendor.mjs` to drop the parts the game does not use.
import re,glob,sys
src=sys.argv[1]; out=sys.argv[2]
def load(g): return open(glob.glob(src+'/*Group '+g+' *')[0],encoding='utf-8').read().split('\n')
def slice_(L,start_pat,end_pat):
    i=next(k for k,l in enumerate(L) if re.search(start_pat,l)); j=next(k for k,l in enumerate(L) if re.search(end_pat,l))
    while L[j-1].strip().startswith('//') or not L[j-1].strip(): j-=1
    return L[i:j],i
def module(g,end,extra=''):
    L=load(g)
    i0=next(k for k,l in enumerate(L) if 'function showErrorBanner' in l)
    k=i0+1
    while L[k]!='    }': k+=1
    j=next(n for n,l in enumerate(L) if re.search(end,l))
    body=L[k+1:j]
    names=[]
    for l in body:
        m=re.match(r'    (?:function|class) (\w+)',l) or re.match(r'    const (ATLAS_UV)\b',l)
        if m: names.append(m.group(1))
    code="// Extracted from the provided Macau 2026 Group %s studio (tools/extract_studios.py).\nimport * as THREE from 'three';\n\n"%g
    code+='\n'.join(l[4:] if l.startswith('    ') else l for l in body)+'\n'+extra+'\nexport { '+', '.join(names)+' };\n'
    open(f'{out}/group{g}.js','w').write(code); print(g,len(body),names)
A=load('A')
a=next(k for k,l in enumerate(A) if 'const atlasTex = createMacauCarAtlas();' in l)
b=next(k for k in range(a,len(A)) if re.match(r'      (const|//|let)',A[k]) and k>a+10 and 'sharedMats = {' not in A[k] and any('sharedMats = {' in x for x in A[a:k]) and A[k-1].strip()=='')
mats='export function createSharedMats() {\n'+'\n'.join(l[4:] for l in A[a:b])+'\n  return sharedMats;\n}'
module('A',r'function initStudio',mats)
module('B',r'function buildStartStraightStage')
module('C',r'function buildCorridorStage')
module('E',r'function buildMacauHillsideStage')
