FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt requirements-dev.txt ./
RUN pip install -r requirements-dev.txt
COPY . .
RUN install -m 755 bin/fluidlab /usr/local/bin/fluidlab && useradd --create-home lab && mkdir -p data && chown lab data
USER lab
EXPOSE 8080
CMD ["uvicorn", "--factory", "web.app:create_app", "--host", "0.0.0.0", "--port", "8080"]
