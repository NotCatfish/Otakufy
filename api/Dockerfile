FROM python:3.12-slim@sha256:8848c6f3339f21eb1a2d90d62b26e818a43e16eb9976f5e59d292cf2c2357f2d

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    ENV=production

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend source and private question banks (api/data/ is gitignored; build context includes it)
COPY src/ ./src/
COPY data/ ./data/

RUN groupadd --system appuser \
    && useradd --system --gid appuser --create-home appuser \
    && mkdir -p /app/.cache/listening /app/secure_uploads \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

CMD ["sh", "-c", "uvicorn src.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
