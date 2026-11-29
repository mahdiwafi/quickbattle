FROM node:24-alpine
ARG BUILD_ID=dev
ENV BUILD_ID=${BUILD_ID}
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "src/server/index.ts"]
