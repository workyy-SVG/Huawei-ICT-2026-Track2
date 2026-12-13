FROM node:22.22.2-bookworm-slim AS js
WORKDIR /app
COPY review-runtime/package.json review-runtime/package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
FROM python:3.11-slim-bookworm
WORKDIR /app
RUN pip install --no-cache-dir --index-url https://repo.huaweicloud.com/repository/pypi/simple agentarts-sdk==0.1.13
COPY --from=js /usr/local/bin/node /usr/local/bin/node
COPY --from=js /app/node_modules/zod ./node_modules/zod
COPY src/model-router.mjs src/compare-models.mjs ./src/
COPY review-runtime/app.py review-runtime/qwen_iam.py review-runtime/worker.mjs ./review-runtime/
USER 10001:10001
EXPOSE 8080
CMD ["python","-B","review-runtime/app.py"]
