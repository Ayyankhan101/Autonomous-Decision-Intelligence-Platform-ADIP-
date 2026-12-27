# The server of the public demo. `deploy.sh` in this folder makes the build folder: the committed code,
# server.py, start.sh, requirements.txt and the demo databases. No password, hash or key is in the image.
FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt
COPY . .
RUN python -m compileall -q jevcity adip vision server.py && useradd --no-create-home demo
USER demo
# The smallest size has a quarter of a processor. More math threads than one only wait for each other.
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["sh", "start.sh"]
