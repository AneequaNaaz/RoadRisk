import os, base64, io
from flask import Flask, request, jsonify
from PIL import Image
from ultralytics import YOLO
app = Flask(__name__)
model = YOLO(os.environ['POTHOLE_WEIGHTS'])
@app.post('/detect')
def detect():
    image = Image.open(io.BytesIO(base64.b64decode(request.json['image']))).convert('RGB')
    result = model.predict(image, conf=0.5, verbose=False)[0]
    return jsonify(predictions=[{'label': result.names[int(b.cls.item())], 'confidence': float(b.conf.item())} for b in result.boxes])
if __name__ == '__main__':
    app.run(host='127.0.0.1', port=5001)
