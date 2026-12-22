import sys,os,glob,re
from PIL import Image,ImageDraw
def sheet(files,out,W=110,cols=18,bg=(250,244,236,255)):
    rows=-(-len(files)//cols); s=Image.new('RGBA',(W*cols,(W+12)*rows),bg); d=ImageDraw.Draw(s)
    for i,f in enumerate(files):
        im=Image.open(f).convert('RGBA'); im.thumbnail((W,W)); x=(i%cols)*W;y=(i//cols)*(W+12)
        s.alpha_composite(im,(x,y)); d.text((x+2,y+W),os.path.basename(f)[:-5][-17:],fill=(90,60,40,255))
    s.convert('RGB').save(out)
def key(f): return [int(x) if x.isdigit() else x for x in re.split(r'(\d+)',os.path.basename(f))]
if __name__=='__main__':
    D=sys.argv[1]; pre=sys.argv[3]
    fs=sorted([f for f in glob.glob(D+'/*.webp') if re.match(pre,os.path.basename(f))],key=key)
    sheet(fs,sys.argv[2])
