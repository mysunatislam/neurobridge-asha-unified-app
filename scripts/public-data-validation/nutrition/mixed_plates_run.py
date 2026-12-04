# Mixed plates: score Asha's food model on Open Images photos with 2+ verified foods.
import json, sys, numpy as np, onnxruntime as ort
from PIL import Image
MODEL, MIX = sys.argv[1], sys.argv[2]
CL = ["achar","apple","bakarkhani","banana","beguni","bell_pepper","bhorta","bread","cabbage","cake","carrot","cauliflower","chicken_curry","chili","chomchom","chop","cucumber","curry","dal","egg_curry","fish_curry","french_fries","fried_chicken","fried_fish","fuchka","grape","grapefruit_pomelo","haleem","hamburger","jalebi","jhalmuri","kabab","kotkoti","lemon_lime","milk","muglai_paratha","mutton_roast","noodles","not_food","omelette","onion","orange","paratha","peach","pear","peyaju","pineapple","pitha","pizza","polao","pomegranate","potato","prawn_curry","pumpkin","rasmalai","rice","roast_chicken","salad","sandesh","sandwich","shawarma","singara_samosa","strawberry","tea","tomato","watermelon"]
s = ort.InferenceSession(MODEL, providers=["CPUExecutionProvider"]); inp = s.get_inputs()[0].name
meta = json.load(open(f"{MIX}/multi.json")); out = {}
def run(im): a = np.asarray(im.resize((224, 224), Image.BILINEAR), dtype=np.float32)[None]; return s.run(None, {inp: a})[0][0]
for i, (k, v) in enumerate(meta.items()):
    im = Image.open(f"{MIX}/img/{k.replace('/', '_')}.jpg").convert("RGB"); W, H = im.size
    side = round(min(W, H) * 0.8); x0, y0 = (W - side) // 2, (H - side) // 2   # the app's viewfinder square
    sq = im.crop((x0, y0, x0 + side, y0 + side)); c = round(side * 0.6)
    crops = {"centre": sq, "tl": sq.crop((0, 0, c, c)), "tr": sq.crop((side - c, 0, side, c)), "bl": sq.crop((0, side - c, c, side)), "br": sq.crop((side - c, side - c, side, side)), "mid": sq.crop(((side - c) // 2, (side - c) // 2, (side + c) // 2, (side + c) // 2))}
    out[k] = {n: [round(float(p), 4) for p in run(cr)] for n, cr in crops.items()}
    if i % 100 == 0: print(i, file=sys.stderr)
json.dump({"classes": CL, "probs": out}, open(f"{MIX}/probs.json", "w"))
