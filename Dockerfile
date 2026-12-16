FROM python:3.13-alpine
WORKDIR /opt/orbit
COPY deploy/serve.py deploy/serve.py
COPY web/ web/
RUN test -s web/index.html && test -s web/app.mjs && test -s web/style.css \
    && test -s web/core.mjs && test -s web/linux/guest.js && test -s web/linux/vendor/v86.wasm
USER 65534:65534
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=3s \
  CMD ["python3", "-B", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8080/', timeout=3).close()"]
CMD ["python3", "-B", "deploy/serve.py", "--bind", "0.0.0.0"]
