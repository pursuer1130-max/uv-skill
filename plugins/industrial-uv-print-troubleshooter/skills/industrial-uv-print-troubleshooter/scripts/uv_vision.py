"""Local pixel-space artwork proofs. No spooler, queue, device write or print metadata."""
import json
import math
import hashlib
import sys
import os
from pathlib import Path
from PIL import Image, ImageOps, ImageFilter, ImageDraw
import numpy as np

def require(ok,code):
    if not ok:
        raise ValueError(code)

def load_image(name):
    p=Path(name)
    require(p.is_absolute() and p.is_file() and not p.is_symlink(),'LOCAL_IMAGE_REQUIRED')
    with Image.open(p) as im:
        require(im.width*im.height <= 40000000 and min(im.size)>=32,'IMAGE_DIMENSIONS')
        require(im.mode in ('L','RGB','RGBA','LA','P'),'USE_RGB_OR_GRAY_PROOF_COPY')
        return ImageOps.exif_transpose(im).convert('RGBA')

def asmask(x):
    return Image.fromarray(np.asarray(x,dtype=np.uint8)*255)

def read_art(art,line):
    if line:
        ink=np.asarray(art.convert('L'),dtype=np.float32)
        a=np.asarray(art.getchannel('A'),dtype=np.float32)
        strength=np.clip((240-ink)/225,0,1)*a
        alpha=Image.fromarray(np.uint8(strength))
        art=Image.new('RGBA',art.size,(0,0,0,0))
        art.putalpha(alpha)
    box=art.getchannel('A').point(lambda x:255 if x>35 else 0).getbbox()
    require(box,'EMPTY_ARTWORK')
    return art.crop(box)

def runs(row):
    borders=np.flatnonzero(np.diff(np.r_[False,row,False].astype(np.int8)))
    return list(zip(borders[::2],borders[1::2]))

def target_mask(src):
    alpha=src.getchannel('A')
    if alpha.getextrema()[0]<10 and np.mean(np.asarray(alpha)<10)>.02:
        return alpha.point(lambda a:255 if a>=128 else 0)
    a=np.float32(src.convert('L'))
    rim=np.concatenate((a[0],a[-1],a[:,0],a[:,-1]))
    bg=np.median(rim)
    cutoff=max(18,4*np.median(abs(rim-bg)))
    return asmask(abs(a-bg)>cutoff).filter(ImageFilter.MedianFilter(5))

def outline_fit(src,art):
    mask=target_mask(src)
    box=mask.getbbox()
    require(box and min(box[2]-box[0],box[3]-box[1])>32,'NO_PRODUCT_CONTOUR')
    w,h=box[2]-box[0],box[3]-box[1]
    ratio=(w/h)/(art.width/art.height)
    require(.85<ratio<1.15,'LINE_ASPECT_MISMATCH')
    # Optimize against real silhouette pixels independently of background tone.
    scale=min(1.,550/max(w,h))
    dims=(round(w*scale),round(h*scale))
    m=mask.crop(box).resize(dims,Image.Resampling.NEAREST)
    pad=16
    m=ImageOps.expand(m,pad,fill=0)
    boundary=(np.asarray(m)>0)&(np.asarray(m.filter(ImageFilter.MinFilter(3)))==0)
    def sample(x):
        yy,xx=np.nonzero(x)
        return xx,yy
    bx,by=sample(boundary)
    require(len(bx)>40,'INSUFFICIENT_EDGE')
    best=None
    for factor in (.985,1.,1.015):
        d=tuple(round(v*factor) for v in dims)
        img=Image.new('L',m.size)
        img.paste(art.getchannel('A').resize(d,Image.Resampling.LANCZOS),(pad+(dims[0]-d[0])//2,pad+(dims[1]-d[1])//2))
        field=np.asarray(img.filter(ImageFilter.GaussianBlur(1.5)),dtype=float)
        for y in range(-8,9):
            for x in range(-8,9):
                score=float(np.mean(field[by-y,bx-x]))
                if best is None or score>best[0]:
                    best=score,x,y,factor
    score,x,y,factor=best
    resized=art.resize((round(w*factor),round(h*factor)),Image.Resampling.LANCZOS)
    xy=round(box[0]+x/scale+(w-resized.width)/2),round(box[1]+y/scale+(h-resized.height)/2)
    layer=Image.new('RGBA',src.size)
    layer.alpha_composite(resized,xy)
    ink=np.asarray(layer.getchannel('A'))>32
    outside=int(np.count_nonzero(ink & (np.asarray(mask)==0)))
    require(ink.any() and score>8,'OUTLINE_AMBIGUOUS')
    # Keep the original fit for auditing, clip only the separate proof layer.
    info={'box':list(box),'offset':list(xy),'size':list(resized.size),'edgeResponse':round(score/255,3),
          'outsidePixelsBeforeClip':outside,'outsideFraction':round(outside/int(ink.sum()),5),
          'edgeSearchLimit':abs(x)==8 or abs(y)==8}
    layer.putalpha(Image.fromarray(np.minimum(np.asarray(layer.getchannel('A')),np.asarray(mask))))
    return layer,mask,[info]

def tall_objects(src):
    # Long boundary pairs on a textured bed. Search orientation independently per edge.
    w,h=src.size
    s=min(1,700/max(w,h))
    small=src.convert('L').resize((round(w*s),round(h*s)),Image.Resampling.LANCZOS)
    a=np.float32(small.filter(ImageFilter.GaussianBlur(.85)))
    H,W=a.shape
    y=np.arange(round(.10*H),round(.93*H))
    grad=abs(a[:,4:]-a[:,:-4])
    grad=np.pad(grad,((0,0),(2,2)))
    votes=[]
    for slope in np.arange(-.14,.141,.004):
        xx=np.arange(W)[None,:]+np.rint((y[:,None]-H/2)*slope).astype(int)
        valid=(xx>=3)&(xx<W-3)
        g=grad[y[:,None],np.clip(xx,0,W-1)]*valid
        score=np.minimum(g,42).mean(0)
        for i in np.argsort(-score)[:8]:
            votes.append((float(score[i]),int(i),float(slope)))
    edges=[]
    for strength,x,k in sorted(votes,reverse=True):
        if strength<11 or any(abs(x-e[0])<W*.065 for e in edges):
            continue
        edges.append((x,k,strength))
        if len(edges)==12: break
    edges.sort()
    pairs=[]
    for i,(x,k,v) in enumerate(edges):
        for z,l,u in edges[i+1:]:
            width=z-x
            if not (.105*H<width<.46*H and abs(k-l)<.055):continue
            interior=max([p for q,r,p in edges if x<q<z] or [0])
            merit=min(v,u)+.4*max(v,u)-.85*interior-45*abs(k-l)
            pairs.append((merit,x,z,(k+l)/2))
    result=[]
    for merit,x,z,k in sorted(pairs,key=lambda p:p[0]*(p[2]-p[1])**0.5,reverse=True):
        if merit<14 or any(x<=e[1] and z>=e[0] for e in result):continue
        mid=(x+z)/2
        lines=np.arange(H)
        xt=np.rint(mid+(lines[:,None]-H*.5)*k+np.arange(-int(.34*(z-x)),int(.34*(z-x)))).astype(int)
        strip=a[lines[:,None],np.clip(xt,0,W-1)]
        vert=np.abs(strip[4:]-strip[:-4]).mean(1)
        top=int(np.argmax(vert[:int(.16*H)]))+2
        bottom=int(np.argmax(vert[int(.84*H):]))+int(.84*H)+2
        if top<3 or bottom>=H-3 or min(vert[top-2],vert[bottom-2])<6:continue
        result.append((x,z,k,top,bottom,merit))
    require(0<len(result)<=16,'LONG_EDGES_UNRESOLVED')
    return sorted(result),s,H

def multi_fit(src,art,fraction,level):
    require(.1<=fraction<=.9 and .10<=level<=.90,'PLACEMENT_RANGE')
    objects,s,H=tall_objects(src)
    layer=Image.new('RGBA',src.size)
    mask=Image.new('L',src.size)
    rows=[]
    for x,z,k,top,bottom,merit in objects:
        mid=(x+z)/2
        def point(xx,yy):
            return (round((xx+k*(yy-H/2))/s),round(yy/s))
        quad=[point(u,v) for u,v in [(x,top),(z,top),(z,bottom),(x,bottom)]]
        ImageDraw.Draw(mask).polygon(quad,fill=255)
        cx,cy=point(mid,top+level*(bottom-top))
        width=round((z-x)*fraction/s)
        height=round(width*art.height/art.width)
        require(width>4 and 4<height<(bottom-top)/s*min(level,1-level)*1.8,'ART_TOO_TALL')
        angle=math.degrees(math.atan(k))
        tile=art.resize((width,height),Image.Resampling.LANCZOS).rotate(angle,Image.Resampling.BICUBIC,expand=True)
        layer.alpha_composite(tile,(cx-tile.width//2,cy-tile.height//2))
        rows.append({'outlineEstimate':quad,'center':[cx,cy],'rotationCCW':round(angle,2),
                    'artSize':[width,height],'edgeStrength':round(merit,1)})
    require(not np.any((np.asarray(layer.getchannel('A'))>0)&(np.asarray(mask)==0)),'ART_OUTSIDE_ESTIMATE')
    return layer,mask,rows

def rigid(src,art,folder):
    require(src.size==art.size,'CANVAS_MISMATCH')
    w,h=src.size
    mask=target_mask(src)
    strength=np.clip((240-np.float32(art.convert('L')))/225,0,1)*np.float32(art.getchannel('A'))
    ink=np.uint8(strength)
    require(np.any(ink>128),'EMPTY_INK')
    gray=src.convert('L')
    field=np.clip(np.float32(gray.filter(ImageFilter.GaussianBlur(12)))-np.float32(gray),-20,20)
    field[np.asarray(mask)==0]=0
    def match(a,b):
        c=np.fft.irfft2(np.fft.rfft2(a)*np.conj(np.fft.rfft2(b)),s=a.shape)
        n=min(48,min(a.shape)//4)
        window=np.roll(c,(n,n),(0,1))[:2*n+1,:2*n+1]
        y,x=np.unravel_index(window.argmax(),window.shape)
        return int(x-n),int(y-n)
    dx,dy=match(field,ink)
    samples=[]
    for a,b in zip(np.array_split(field,5),np.array_split(ink,5)):
        for u,v in zip(np.array_split(a,4,1),np.array_split(b,4,1)):
            if (v>128).sum()>800:samples.append(match(u,v))
    require(len(samples)>=4 and max(abs(dx),abs(dy))<48,'INSUFFICIENT_FEATURES')
    layer=Image.new('L',src.size)
    layer.paste(Image.fromarray(ink),(dx,dy))
    require(np.count_nonzero(layer)==np.count_nonzero(ink),'CANVAS_CLIP')
    outside=int(((np.asarray(layer)>32)&(np.asarray(mask)==0)).sum())
    result=dict(status='review_required',productionReady=False,translation=[dx,dy],scale=1,
                localOffsets=samples,outsidePixels=outside,units='pixels',physicalCalibration=False)
    (folder/'placement.json').write_text(json.dumps(result,indent=2),encoding='utf8')
    color=Image.new('RGBA',src.size,(0,98,220,0))
    color.putalpha(layer)
    color.save(folder/'registration.png')
    return result


def vision(args,folder):
    require(len(args) in (3,5) and args[0] in ('line','multi','rigid'),'VISION_ARGS')
    mode,scan,artfile=args[:3]
    src=load_image(scan)
    if mode=='rigid':return rigid(src,load_image(artfile),folder)
    art=read_art(load_image(artfile),mode=='line')
    if mode=='line':
        require(len(args)==3,'LINE_ARGS')
        layer,mask,rows=outline_fit(src,art)
    else:
        fraction,level=map(float,args[3:] or ['0.38','0.385'])
        layer,mask,rows=multi_fit(src,art,fraction,level)
    alpha=layer.getchannel('A')
    require(alpha.getbbox(),'EMPTY_RESULT')
    paper=Image.new('RGBA',src.size,(244,244,244,255))
    paper.alpha_composite(src)
    preview=paper.convert('RGB')
    tint=Image.new('RGB',src.size,(0,85,149)) if mode=='line' else layer.convert('RGB')
    preview.paste(tint,mask=alpha)
    preview.thumbnail((1400,1800),Image.Resampling.LANCZOS)
    preview.save(folder/'preview.png')
    layer.save(folder/'artwork.png')
    mask.save(folder/'estimated-area.png')
    alpha.save(folder/'white-mask.png')
    gloss=np.float32(layer.convert('L'))*np.float32(alpha)/255
    Image.fromarray(np.uint8(gloss)).save(folder/'lightness-mask.png')
    def digest(name):
        with open(name,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
    result={'mode':mode,'imagePixels':list(src.size),'objects':rows,'scanHash':digest(scan),
            'artHash':digest(artfile),'physicalCalibration':False,'productionReady':False,
            'units':'pixels','status':'review_required'}
    (folder/'placement.json').write_text(json.dumps(result,indent=2),encoding='utf8')
    return {'objects':len(rows),'mode':mode,'status':'review_required','productionReady':False}


if __name__=='__main__':
    folder=Path(sys.argv[1])
    folder.mkdir(parents=True,exist_ok=False)
    print(json.dumps(vision(sys.argv[2:],folder)))
