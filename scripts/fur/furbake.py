import numpy as np, cv2, glob, os, re, sys
from scipy import ndimage as ndi
SRC=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../public/hamster')+'/'
WHITE=np.array([244,238,233],np.float32)
def load(f):
    a=cv2.imread(f,cv2.IMREAD_UNCHANGED)
    if a.shape[2]==3: a=np.dstack([a,np.full(a.shape[:2],255,np.uint8)])
    return a[...,[2,1,0,3]].astype(np.float32)
def disk(r): return cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,2*r+1)).astype(bool)
def analyse(a,name):
    rgb=a[...,:3]; op=a[...,3]>200
    L=rgb.mean(-1); C=rgb.max(-1)-rgb.min(-1)
    light=op&(L>215)&(C<26)
    if light.sum()<60: return None
    # 白毛：最亮低彩度的眾數
    h=np.bincount(L[light].astype(int),minlength=256); h=np.convolve(h,np.ones(5),'same'); lw=h.argmax()
    W=np.median(rgb[light&(abs(L-lw)<5)],0); Lw=W.mean()
    # 扣掉白毛本身的色偏再看彩度
    n=rgb/W*Lw; Cn=n.max(-1)-n.min(-1)
    scale=max(1,round(np.sqrt(op.sum())/110)) # 小圖用小的筆刷
    # 耳朵是粉的（紅比綠多），條紋是灰的：用紅綠差把耳朵根部分開
    rg=ndi.uniform_filter(n[...,0]-n[...,1],3)
    cand=op&(Cn<20)&(L<Lw-13)&(L>135)&(rg<13)
    core=ndi.binary_opening(cand,disk(scale))
    lab,k=ndi.label(ndi.binary_dilation(core,disk(scale)))
    if not k: return dict(W=W,Lw=Lw,mask=np.zeros(op.shape,bool),core=core,Ls=0,scale=scale)
    ar=ndi.sum(core,lab,range(1,k+1)); mx=ar.max()
    keep=np.zeros_like(core)
    for i in range(k):
        big=ar[i]>=max(12,mx*0.10)
        small=re.match(r'(a_|hamster_)(walk|carry|push|stand|t_look)|w_|hamster_turn',name) and ar[i]>=max(8,mx*0.012) # 側面：耳朵旁露出的一小塊
        if big and 'wheel' in name and ar[i]<mx: big=False  # 跑輪上只有背上那一條，腳和耳朵的陰影不算
        if big or small: keep|=core&(lab==i+1)
    # 長回被開運算磨掉的邊角
    mask=keep
    for _ in range(scale+1): mask=ndi.binary_dilation(mask)&cand
    mask|=keep
    mask=ndi.binary_fill_holes(ndi.binary_closing(mask,disk(1)))&op&(L>125)
    Ls=np.percentile(L[keep],25) if keep.any() else 0
    return dict(W=W,Lw=Lw,mask=mask,core=keep,Ls=Ls,scale=scale)
if __name__=='__main__':
    os.makedirs('mask',exist_ok=True); rows=[]
    for f in sorted(glob.glob(SRC+'*.webp')):
        n=os.path.basename(f)[:-5]
        if not re.match(r'(a_|w_\d|f_|hamster|ov_)',n): continue
        a=load(f); r=analyse(a,n)
        out=a.copy()
        if r:
            out[r['mask'],:3]=[255,0,200]; rows.append((n,r['W'].astype(int).tolist(),round(float(r['Ls'])),int(r['mask'].sum()),round(r['mask'].sum()/(a[...,3]>200).sum(),3)))
        else: rows.append((n,None))
        cv2.imwrite(f'mask/{n}.webp',out[...,[2,1,0,3]].clip(0,255).astype(np.uint8),[cv2.IMWRITE_WEBP_QUALITY,90])
    for r in rows[::9]: print(r)
    print('none',[r[0] for r in rows if not r[1] or r[3]==0])
