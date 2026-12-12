# Synthetic camera check for the breathing monitor. Takes MediaPipe's public sample portrait
# (https://storage.googleapis.com/mediapipe-assets/portrait.jpg) and moves everything below the
# neck up and down with a real BIDMC breathing recording, plus camera noise. Writes a 640x480
# 15 fps .y4m for Chromium's fake camera (tests/breathing-camera-browser.mjs) and prints the
# hand-annotated reference rate for the clip.
#
# python3 make-video.py <record 01-53> <out.y4m> <peak-to-peak px> <seconds> [pause_at_s|-1] [portrait.jpg]
# Env BIDMC = folder with bidmc_XX_Signals.csv / _Breaths.csv.
import os
import sys, numpy as np
BIDMC = os.environ.get('BIDMC', 'bidmc')
PORTRAIT = sys.argv[6] if len(sys.argv) > 6 else 'portrait.jpg'
from PIL import Image
rec = sys.argv[1]; out = sys.argv[2]; ptp = float(sys.argv[3]); secs = int(sys.argv[4]); pause_at = float(sys.argv[5]) if len(sys.argv)>5 else -1
img = Image.open(PORTRAIT).convert('RGB')
# fit 820x1024 into 640x480: crop the top 656 rows (head+chest) and scale to 480 high
img = img.crop((0, 0, 820, 656)).resize((600, 480), Image.BILINEAR)
canvas = Image.new('RGB', (640, 480), (90, 60, 55)); canvas.paste(img, (20, 0))
base = np.asarray(canvas).astype(np.float32)
neck = 250  # rows below this move with breathing
rows = [l.split(',') for l in open(f'{BIDMC}/bidmc_{rec}_Signals.csv').read().strip().split('\n')[1:]]
resp = np.array([float(r[1]) for r in rows])
fs = 15; n = secs*fs; start = 60*125
idx = (start + np.arange(n)*125/fs).astype(int)
w = resp[idx]; w = (w - w.mean()); w = w / (w.max()-w.min()) * ptp
if pause_at >= 0:
    a = int(pause_at*fs); w[a:a+25*fs] = w[a]
rng = np.random.default_rng(1)
H, W = 480, 640
yy = np.arange(H, dtype=np.float32)
with open(out, 'wb') as f:
    f.write(b'YUV4MPEG2 W640 H480 F15:1 Ip A1:1 C420jpeg\n')
    for k in range(n):
        d = w[k]
        # rows below the neck sample from y - d (content moves down by d); bilinear in y, blended over 30 rows
        shift = np.clip((yy - neck)/30, 0, 1) * d
        src = np.clip(yy - shift, 0, H-1); y0 = np.floor(src).astype(int); y1 = np.minimum(y0+1, H-1); fr = (src - y0)[:, None, None]
        frame = base[y0]*(1-fr) + base[y1]*fr
        frame = np.clip(frame + rng.normal(0, 2.0, frame.shape), 0, 255)
        r, g, b = frame[...,0], frame[...,1], frame[...,2]
        Y = 0.299*r+0.587*g+0.114*b; U = -0.169*r-0.331*g+0.5*b+128; V = 0.5*r-0.419*g-0.081*b+128
        U = U.reshape(240,2,320,2).mean((1,3)); V = V.reshape(240,2,320,2).mean((1,3))
        f.write(b'FRAME\n'); f.write(np.clip(Y,0,255).astype(np.uint8).tobytes()); f.write(np.clip(U,0,255).astype(np.uint8).tobytes()); f.write(np.clip(V,0,255).astype(np.uint8).tobytes())
# reference rate from annotations in the window
br = [int(l.split(',')[0]) for l in open(f'{BIDMC}/bidmc_{rec}_Breaths.csv').read().strip().split('\n')[1:] if l.split(',')[0].strip() not in ('','NaN')]
t = [(b-start)/125 for b in br if start <= b < start+secs*125]
print('ref rate', (len(t)-1)/(t[-1]-t[0])*60 if len(t)>2 else None, 'breaths', len(t))
