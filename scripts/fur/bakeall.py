import sys, os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from furmake import *
from multiprocessing import Pool
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../public/hamster')+'/fur/'
def one(n):
    a,r=prep(n); res=[]
    src=os.path.getsize(SRC+n+'.webp')
    for k,(d,l) in FURS.items():
        o=paint(a,r,d,l); p=f'{OUT}{k}/{n}.webp'
        cv2.imwrite(p,o[...,[2,1,0,3]],[cv2.IMWRITE_WEBP_QUALITY,84])
        b=load(p); m=ndi.binary_erosion(r['mask'],iterations=1)
        L=a[...,:3].mean(-1)
        dk=m&(abs(L-r['Ls'])<4); fur=(abs(L-r['Lw'])<4)&(a[...,3]>200)&~ndi.binary_dilation(r['mask'],iterations=3)&((a[...,:3].max(-1)-a[...,:3].min(-1))<20)
        o3=a[...,:3]; rg=(o3/r['W']*r['Lw']); rg=rg[...,0]-rg[...,1]; Lo=o3.mean(-1)
        part=ndi.binary_opening((rg>17)&(Lo>160)&(Lo<226)&(a[...,3]>200)&(o3.max(-1)-o3.min(-1)<62),disk(2 if r['scale']>1 else 1)) # 耳朵、手腳
        hue=np.array(d,np.float32)-WHITE; hue/=np.linalg.norm(hue); eh=EAR-WHITE; 
        df=np.abs(b[...,:3]-o3).max(-1); leak=int((part&(df>30)).sum())
        LEAK=globals().setdefault('LEAKS',None)
        res.append((n,k,np.median(b[dk][:,:3],0) if dk.sum()>25 else None,np.median(b[fur][:,:3],0),bool((abs(b[...,3]-a[...,3])>40).mean()<.002),b.shape==a.shape,leak,int(part.sum())))
    return res
if __name__=='__main__':
    for k in FURS: os.makedirs(OUT+k,exist_ok=True)
    N=names()
    with Pool(2) as p: R=[x for y in p.map(one,N,8) for x in y]
    print(len(N),'frames')
    for k in FURS:
        d=[(np.abs(x[2]-np.array(FURS[k][0])).max(),x[0]) for x in R if x[1]==k and x[2] is not None]
        w=[(np.abs(x[3]-WHITE).max(),x[0]) for x in R if x[1]==k]
        print(k,'條紋最大色差',max(d),'量到',len(d),'白毛最大色差',max(w),'外形一致',all(x[4] and x[5] for x in R if x[1]==k))
        lk=sorted([(x[6],x[7],x[0]) for x in R if x[1]==k],reverse=True)[:4]; print('   耳朵手腳被染到的像素 最多',lk)
