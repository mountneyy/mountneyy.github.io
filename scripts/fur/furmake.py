import sys, os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from furbake import *
from sheet import key
# 深色（背上）、淺色（額頭那塊）
FURS={'caramel':((214,142,88),(232,178,132)),'milktea':((204,171,136),(224,199,170)),'brownsugar':((134,100,82),(170,138,118)),
      'peach':((240,166,156),(247,199,189)),'moonblue':((142,163,204),(180,196,224)),'matcha':((156,182,122),(190,209,160))}
EAR=np.array([222,190,182],np.float32)
def tidy(a,name,r):
    """分清楚哪裡是耳朵：earmask＝要畫成耳朵粉色，white＝要畫回白毛（都是 0–1 的柔邊）"""
    m=r['mask']; z=np.zeros(m.shape,np.float32); r['earmask']=z; r['white']=z; r['earcol']=EAR; r['fill']=None
    if not m.any(): return
    rgb=a[...,:3]; L=rgb.mean(-1); C=rgb.max(-1)-rgb.min(-1); sc=r['scale']
    rg=ndi.gaussian_filter((rgb/r['W']*r['Lw'])[...,0]-(rgb/r['W']*r['Lw'])[...,1],.8)
    pink=ndi.binary_opening((rg>15)&(L>160)&(L<226)&(C<66)&(a[...,3]>200),disk(sc+1))
    lab,k=ndi.label(m,np.ones((3,3))); ar=ndi.sum(m,lab,range(1,k+1)); main=int(np.argmax(ar))+1
    # 只看緊鄰條紋的粉色（耳朵），手、鼻子不管
    pl,pk=ndi.label(pink); nearm=ndi.binary_dilation(m,iterations=4*sc)
    e=np.zeros_like(m)
    for i in range(1,pk+1):
        c=pl==i
        if (c&nearm).any() and c.sum()>30*sc: e|=c
    if e.any(): r['earcol']=np.median(rgb[ndi.binary_erosion(e,iterations=1) if ndi.binary_erosion(e).any() else e],0)
    if re.match(r'w_\d|hamster_turn',name): r['earcol']=EAR # 走路的耳朵本來偏橘，跟其他動作統一
    # 圖檔壓縮會讓耳朵邊 2 個像素的粉色變淡：往外擴回去，再把鋸齒磨平
    big=ndi.binary_dilation(e,disk(2 if sc>1 else 1)); es=ndi.gaussian_filter(big.astype(np.float32),1.6 if sc>1 else .8)
    es=np.clip((es-.35)/.3,0,1)
    if re.match(r'w_\d|hamster_turn|(a|hamster)_(stand|carry|push)|hamster_t_look',name):
        rest=m&(lab!=main); dist=np.where(lab==main)[1].min()
        w=np.zeros_like(m); ex=np.zeros_like(m)
        Ls=cv2.medianBlur(L.clip(0,255).astype(np.uint8),5).astype(np.float32)
        for i in range(1,k+1):
            if i==main: continue
            c=lab==i
            touch=(ndi.binary_dilation(c,iterations=3)&pink).sum()/max(1,c.sum())
            if np.where(c)[1].max()>dist-14 and touch>.12 and not re.match('.*stand_[23]|hamster_stand',name): ex|=c   # 近側耳朵的灰邊
            elif re.match(r'w_\d|hamster_turn',name):
                d=c&(Ls<r['Ls']+11); d=ndi.binary_dilation(ndi.binary_opening(d,disk(3)),iterations=3)&c; ex|=d; w|=c&~d # 遠側耳朵／頭頂
            else: w|=c
        g=lambda q: np.clip(ndi.gaussian_filter(ndi.binary_dilation(q,iterations=2).astype(np.float32),1)*1.3,0,1)
        exs=np.clip(ndi.gaussian_filter(ex.astype(np.float32),1)*2,0,1) if ex.any() else z
        r['white']=np.where(ndi.binary_dilation(w,iterations=3),g(w)*(1-exs),0); es=np.maximum(es*(1-0*es),exs)
    r['earmask']=es.astype(np.float32)
    if re.match(r'w_\d|hamster_turn|hamster_t_look|a_stand_1',name):
        # 近側、遠側耳朵整片補成同一個粉（灰邊跟粉之間的縫一起蓋掉）
        q=ndi.binary_closing(np.pad(ex|(e&ndi.binary_dilation(ex,iterations=6)|e),12),disk(5))[12:-12,12:-12]
        q=ndi.binary_dilation(q,iterations=3)&(L<222)&(a[...,3]>120)&~ndi.binary_dilation(lab==main,iterations=2)
        r['fill']=ndi.gaussian_filter(q.astype(np.float32),.7)

def rim(a,name,mask):
    """近側耳朵邊緣的灰：改成跟耳朵一樣的粉"""
    if not re.match(r'w_\d|hamster_turn|hamster_t_back|ov_.*_(hide|wheel)_\d$|a_|hamster_',name): return None
    rgb=a[...,:3]; L=rgb.mean(-1); C=rgb.max(-1)-rgb.min(-1)
    g=np.clip((30-C)/14,0,1)*np.clip((L-135)/20,0,1)*np.clip((214-L)/12,0,1)*(a[...,3]>200)*~ndi.binary_dilation(mask,iterations=2)
    pink=(C>24)&(L>165)&(L<225)&(rgb[...,0]>rgb[...,1]+18)&(rgb[...,2]>rgb[...,1]-14)
    pink=ndi.binary_opening(pink,disk(1))
    if re.match(r'hamster_t_back|ov_.*_hide_\d$|hamster_hide',name): # 背面的耳朵：整片都是粉的
        ys=np.where(a[...,3]>200)[0]; top=np.zeros(L.shape,bool); top[:int(ys.min()+(ys.max()-ys.min())*.36)]=True
        lit=(L>140)&(L<214)&(C<40)&top&(a[...,3]>200)&~ndi.binary_dilation(mask,iterations=3); lit=ndi.binary_opening(lit,disk(1 if a[...,3].astype(bool).sum()<20000 else 3))
        return ndi.gaussian_filter(ndi.binary_dilation(lit,iterations=1).astype(np.float32),.7)*(L>125)*(L<222)
    zone=ndi.binary_dilation(pink,iterations=26 if name=='hamster_t_back' else 9 if a.shape[0]>300 and (a[...,3]>200).sum()>30000 else 4)&ndi.binary_opening(g>.25,disk(1))
    return g*ndi.binary_dilation(zone,iterations=1)
def prep(name):
    a=load(SRC+name+'.webp'); r=analyse(a,name)
    if name=='hamster_held_2': r['mask'][:,int(a.shape[1]*.66):]=False
    tidy(a,name,r); r['rim']=rim(a,name,r['mask']); return a,r
def paint(a,r,dark,light):
    dark=np.array(dark,np.float32); light=np.array(light,np.float32)
    rgb=a[...,:3].copy(); L=rgb.mean(-1); C=rgb.max(-1)-rgb.min(-1); W,Lw,Ls=r['W'],r['Lw'],r['Ls']
    # 白毛統一成同一個奶油白
    w=np.clip((L-(Lw-45))/30,0,1)*np.clip((34-C)/10,0,1)*(a[...,3]>0)
    out=rgb+(w[...,None]*(WHITE-W))
    # 裁切邊有一圈比白毛還亮的白線：壓回同一個白
    hot=np.clip((L-Lw-1)/3,0,1)*np.clip((30-C)/10,0,1); out=out*(1-hot[...,None])+WHITE*hot[...,None]
    if r['rim'] is not None:
        e=EAR*np.clip(L/196,0.7,1.05)[...,None]; out=out*(1-r['rim'][...,None])+e*r['rim'][...,None]
    m=r['mask']
    if m.any():
        # 條紋內部：深淺照原圖（去雜訊），顏色固定
        Lm=cv2.medianBlur(L.clip(0,255).astype(np.uint8),5 if r['scale']>1 else 3).astype(np.float32)
        t=np.clip((Lm-Ls-5)/max(8,(Lw-Ls)*0.45-5),0,1)[...,None]
        tone=dark*(1-t)+light*t
        gray=np.full(3,1.0,np.float32)
        near=ndi.binary_dilation(m,iterations=2)
        # 邊緣是混色：往白的那側按比例混白，往描邊那側按比例混描邊，邊才會乾淨
        Lloc=Lm
        idx=ndi.distance_transform_edt(~ndi.binary_erosion(m,iterations=1) if ndi.binary_erosion(m).any() else ~m,return_distances=False,return_indices=True)
        base=L[idx[0],idx[1]]; tn=tone[idx[0],idx[1]]
        base=ndi.uniform_filter(base,3)
        wm=r['white'][...,None]; em=r['earmask'][...,None]; tn=tn*(1-wm)+WHITE*wm; tn=tn*(1-em)+r['earcol']*em
        up=np.clip((Lw-L)/np.maximum(6,Lw-base),0,1); Lo=92.0
        dn=np.clip((L-Lo)/np.maximum(6,base-Lo),0,1)
        inner=ndi.binary_erosion(m,iterations=1)
        cov=np.where(L>base,up,dn); cov=np.where(inner,np.where(L<base-25,dn,1),cov)
        band=(near&(C<48))[...,None]
        # 往白側的另一端是白毛；往暗側的另一端是描邊
        other=np.where((L>base)[...,None],WHITE,np.array([112,80,66],np.float32))
        mix=other*(1-cov[...,None])+tn*cov[...,None]
        out=np.where(band,mix,out)
    if r.get('fill') is not None:
        ink=np.array([112,80,66],np.float32); cv=np.clip((L-96)/78,0,1)[...,None]; f=r['fill'][...,None]
        out=out*(1-f)+(ink*(1-cv)+r['earcol']*cv)*f
    return np.dstack([out.clip(0,255),a[...,3]]).astype(np.uint8)
def names():
    return [n for n in sorted((os.path.basename(f)[:-5] for f in glob.glob(SRC+'*.webp')),key=lambda n:key(n)) if re.match(r'(a_|w_\d|f_|hamster|ov_)',n)]
if __name__=='__main__':
    from PIL import Image
    t=['a_idle_1','w_5','a_walk_1','a_sleep_2','f_corn_2','a_hold_1','hamster_t_back','a_groom_2','a_stand_2','a_picked_up_2']
    S=230; sh=Image.new('RGBA',(S*len(t),S*7),(250,232,205,255))
    for i,n in enumerate(t):
        a,r=prep(n); sh.alpha_composite(Image.fromarray(a.astype(np.uint8)).resize((S,S),Image.LANCZOS),(i*S,0))
        for j,(d,l) in enumerate(FURS.values()):
            sh.alpha_composite(Image.fromarray(paint(a,r,d,l)).resize((S,S),Image.LANCZOS),(i*S,(j+1)*S))
    sh.convert('RGB').save('fur3.png')
    zz=['w_5','a_walk_1','hamster_t_back','a_stand_3','a_dig_1','ov_tunnel_1_peek_3','a_carry_1','ov_wheel_1_wheel_2']
    z=Image.new('RGBA',(1840,920),(250,232,205,255))
    for i,n in enumerate(zz):
        a,r=prep(n); im=Image.fromarray(paint(a,r,*FURS['caramel'])); im=im.crop(im.getbbox()); im.thumbnail((450,450)); im=im.resize((450,int(450*im.height/im.width))) if im.width<300 else im
        z.alpha_composite(im.crop((0,0,450,455)),((i%4)*460,(i//4)*460))
    z.convert('RGB').save('fur3z.png')
