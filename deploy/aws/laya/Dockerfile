# Laya for AWS Lambda. `deploy.sh` in this folder makes the build folder: app.py, requirements.txt and
# model/ (the ONNX file, the tokenizer and its settings). The model comes from this computer.
FROM public.ecr.aws/lambda/python:3.13-arm64
COPY requirements.txt .
# Only the two files of laya-mlx that make the prompt: the rest of the package needs an Apple computer.
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt \
 && pip install --no-cache-dir --disable-pip-version-check --no-deps --target /tmp/laya laya-mlx==0.2.0 \
 && mkdir laya_text && cp /tmp/laya/laya_mlx/common.py /tmp/laya/laya_mlx/tokenizer.py laya_text/ \
 && cp /tmp/laya/laya_mlx-0.2.0.dist-info/licenses/* laya_text/ && rm -rf /tmp/laya
COPY model/ model/
COPY app.py .
CMD ["app.handler"]
