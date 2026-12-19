"""Bake the aurora sky into one WebP atlas. Run with NumPy and Pillow."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

rng = np.random.default_rng(1225)
rand = rng.random
# Northern lights above the frozen lake.
y,x = np.mgrid[0:900,0:1600]/np.array([900,1600])[:,None,None]
rgb = np.array([3,7,19])+np.array([23,44,72])*y[:,:,None]**2
for phase,color in [(0,[5,95,81]),(1.1,[26,38,88])]:
    base = .16+.10*np.sin(x*8+phase)+.045*np.sin(x*15+phase)
    h = y-base
    rays = np.interp((x+.09*y+.06*np.sin(x*11))*1400,np.arange(1800),rand(1800))
    light = np.exp(-abs(h)/np.where(h>0,.038,.165))*(.72+.28*rays)*(.56+.42*np.cos(x*9+phase))
    rgb = rgb + light[:,:,None]*color
sky = Image.fromarray(rgb.astype('uint8'))
for layer in range(3):
    draw = ImageDraw.Draw(sky)
    draw.rectangle((0,682+layer*98,1600,900),[(20,34,55),(12,23,42),(6,14,29)][layer])
    for i in range(360):
        a = int(1600*rand())
        b = 650+layer*115+55*np.sin(a*.009+layer)+30*rand()
        size = (35+rand()**3*200)*(.7+.2*layer)
        color = [(20,34,55),(12,23,42),(6,14,29)][layer]
        for k in range(14):
            t = k/14
            w = size*(.025+.16*t)*(.6+.55*rand())
            z = b-size*(1-t)
            draw.polygon([(a,z),(a-w,z+size*.23),(a+w,z+size*.23)],color)
    sky = sky.filter(ImageFilter.GaussianBlur(2-layer*.7))
# Keep the same silhouettes and swap the northern lights for rose and wine.
atlas = Image.new("RGB", (1600, 4500))
atlas.paste(sky)
rose = sky.convert("RGB", (.1, .67, .74, 0, .1, .39, .13, 0, .1, .25, .57, 0))
atlas.paste(rose, (0, 900))
violet = sky.convert("RGB", (.14, .35, .44, 0, .15, .27, .25, 0, .3, .76, .83, 0))
ruby = sky.convert("RGB", (.22, .84, .49, 0, .1, .26, .14, 0, .2, .11, .35, 0))
atlas.paste(violet, (0, 1800))
atlas.paste(ruby, (0, 2700))
ice = sky.convert("RGB", (.14, .035, .10, 0, .13, .18, .21, 0, .15, .46, .56, 0))
atlas.paste(ice, (0, 3600))
atlas.save(Path(__file__).parent/'assets/christmas-dust.webp',quality=86,method=6)
