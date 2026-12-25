#!/usr/bin/env python3
"""Crop the provided art sheets into game-ready tiles. Usage: prep_textures.py <assets_dir>"""
import sys,glob,os
from PIL import Image
src=sys.argv[1];out=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'public/textures')
def load(n):return Image.open(glob.glob(f'{src}/*/macau_{n}.webp')[0])
def save(im,n,size):
    big=(min(size[0]*2,max(size[0],im.width)),min(size[1]*2,max(size[1],im.height)))
    for tier,dim,q in (('low',size,86),('high',big,90)):
        os.makedirs(f'{out}/{tier}',exist_ok=True)
        im.resize(dim,Image.LANCZOS).save(f'{out}/{tier}/{n}.webp',quality=q,method=6)
def box(im,a,b,c,d):w,h=im.size;return im.crop((int(a*w),int(b*h),int(c*w),int(d*h)))
save(load('asphalt_street'),'asphalt',(512,512));save(load('asphalt_patch_drain'),'asphalt_patch',(512,512))
for n in ('armco_green_white','armco_yellow_black'):save(box(load(n),0,.02,1,.84),n,(256,128))
save(box(load('barrier_red_white_chevron'),0,0,1,.40),'chevron',(256,128))
save(box(load('concrete_yellow_wall'),.0,.02,1,.98),'concrete_yellow',(128,256))
save(box(load('tecpro_grey_blocks'),.0,.03,1,.97),'tecpro',(128,256))
save(box(load('tyre_wall_green_white'),.0,0,.94,1),'tyres',(256,256))
save(box(load('catch_fence_mesh'),.12,.02,.87,.96),'fence',(128,256))
for a,b,s in (('ashlar_retaining_wall','ashlar',(512,256)),('colonial_cream_villa','villa_cream',(512,256)),('colonial_salmon_facade','villa_salmon',(512,256)),('construction_net_green','net',(512,256)),('highrise_atlas','highrise',(512,256)),('office_glass_facade','glass',(512,256))):save(box(load(a),.01,.02,.99,.98),b,s)
save(box(load('grand_lisboa_gold'),0,0,.5,1),'gold',(256,256))
save(load('crowd_cutout_strip'),'crowd',(1024,128));save(load('flora_banyan_card'),'banyan',(512,256));save(load('flora_palm_card'),'palm',(512,256))
save(load('gantry_banners'),'gantry',(1024,128));save(load('sponsor_strip_atlas'),'sponsors',(1024,256));save(load('grandstand_yellow_roof'),'stand_roof',(1024,256))
