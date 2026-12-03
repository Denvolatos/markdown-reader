import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
SS=4; W=1024*SS
k=824/92*SS; off=100*SS
def P(x,y): return (off+(x-4)*k, off+(y-4)*k)
def R(x,y,w,h): a=P(x,y); b=P(x+w,y+h); return [a,b]
img=Image.new("RGBA",(W,W),(0,0,0,0))
# soft shadow
sh=Image.new("RGBA",(W,W),(0,0,0,0)); d=ImageDraw.Draw(sh)
r0=R(4,4,92,92); d.rounded_rectangle([r0[0][0],r0[0][1]+12*SS,r0[1][0],r0[1][1]+12*SS],radius=185*SS,fill=(0,0,0,90))
sh=sh.filter(ImageFilter.GaussianBlur(14*SS)); img.alpha_composite(sh)
# body with vertical gradient
grad=Image.new("RGBA",(W,W)); gd=ImageDraw.Draw(grad)
top=(29,158,117); bot=(12,94,73)
for y in range(W):
    t=y/W; gd.line([(0,y),(W,y)],fill=tuple(int(top[i]+(bot[i]-top[i])*t) for i in range(3))+(255,))
mask=Image.new("L",(W,W),0); ImageDraw.Draw(mask).rounded_rectangle(r0,radius=185*SS,fill=255)
img.paste(grad,(0,0),mask)
d=ImageDraw.Draw(img)
rad=5*k
d.rounded_rectangle(R(20,24,28,52),radius=rad,fill=(255,255,255,255))
d.rounded_rectangle(R(52,24,28,52),radius=rad,fill=(225,245,238,255))
lr=1.5*k
d.rounded_rectangle(R(25,32,18,3),radius=lr,fill=(15,110,86,255))
for (y,w) in [(40,14),(48,18),(56,11),(64,15)]:
    d.rounded_rectangle(R(25,y,w,3),radius=lr,fill=(93,202,165,255))
font=ImageFont.truetype("/System/Library/Fonts/Supplemental/Georgia.ttf",int(26*k/1.0*0.95))
cx,cy=P(66,50)
d.text((cx,cy),"Σ",font=font,fill=(15,110,86,255),anchor="mm")
img=img.resize((1024,1024),Image.LANCZOS)
img.save(sys.argv[1])
