# ============================================================
# Stage 1: Build shared, then server, then client
# ============================================================
FROM node:20-alpine AS builder

RUN apk add --no-cache python3 make g++ git

WORKDIR /app

# 先复制 package.json 与 lock 文件，利用 Docker 缓存层加速构建
COPY package.json package-lock.json* ./
COPY client/package.json ./client/
COPY server/package.json ./server/
COPY shared/package.json ./shared/

# 安装所有依赖（含 dev，用于构建）
RUN npm install --include=dev

# 复制源代码
COPY shared ./shared
COPY server ./server
COPY client ./client

# 按依赖顺序构建：shared -> server -> client
WORKDIR /app/shared
RUN npm run build

WORKDIR /app/server
RUN npm run build

WORKDIR /app/client
ARG VITE_API_BASE_URL=/api
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build

# ============================================================
# Stage 2: 精简的生产运行时
# ============================================================
FROM node:20-alpine AS runtime

LABEL maintainer="AI Agent Framework"
LABEL description="AI Agent Framework - Vue 3 + Express + SQLite"

WORKDIR /app

# 仅复制 package.json + lock，安装生产依赖（跳过 devDependencies）
COPY package.json ./
COPY server/package.json ./server/
COPY shared/package.json ./shared/
COPY package-lock.json* ./
RUN npm install --omit=dev

# 复制构建产物：server dist / shared dist / client dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/client/dist ./client/dist

# 创建运行时所需目录（SQLite 数据、skills 等，随后由 volume 覆盖）
RUN mkdir -p /app/server/data/db /app/server/data/specs /app/server/skills

# 默认环境变量
ENV NODE_ENV=production
ENV PORT=3000
ENV CORS_ORIGIN=*

EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

WORKDIR /app/server

# 非 root 用户运行，提高安全性
RUN addgroup -S app && adduser -S app -G app && \
    chown -R app:app /app
USER app

CMD ["node", "dist/index.js"]
