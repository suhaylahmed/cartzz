FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY shopping-agent.requirements.txt .
# Chromium for Scrapling's browser fallback (Patchright) and for Playwright.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r shopping-agent.requirements.txt \
    && python -m playwright install --with-deps chromium \
    && python -m patchright install chromium \
    && chmod -R a+rX /ms-playwright \
    && useradd --create-home agent
COPY shopping_agent ./shopping_agent
USER agent
EXPOSE 8090
HEALTHCHECK CMD python -c "from urllib.request import urlopen; urlopen('http://localhost:8090/health', timeout=2)"
CMD ["uvicorn", "shopping_agent.service:app", "--host", "0.0.0.0", "--port", "8090", "--limit-concurrency", "8"]

