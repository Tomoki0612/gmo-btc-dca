FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS web
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY frontend/src/ src/
COPY frontend/public/ public/
WORKDIR /src
COPY umbrel/ui/ umbrel/ui/
COPY umbrel/build.mjs umbrel/
RUN node umbrel/build.mjs

FROM python:3.12-slim-bookworm AS runtime
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY umbrel/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=web /src/umbrel/dist /ui
COPY umbrel/app/__init__.py umbrel/app/store.py umbrel/app/worker.py umbrel/app/server.py umbrel/app/admin.py app/
USER 1000:1000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD ["python","-c","import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"]
FROM runtime AS trial
COPY umbrel/app/offline.py app/exchange.py
CMD ["python","-m","uvicorn","app.server:trial_factory","--factory","--host","0.0.0.0","--port","8000","--workers","1","--no-access-log"]

FROM runtime AS standard
COPY umbrel/app/exchange.py app/
CMD ["python","-m","uvicorn","app.server:factory","--factory","--host","0.0.0.0","--port","8000","--workers","1","--no-access-log"]
