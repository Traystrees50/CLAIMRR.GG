FROM mcr.microsoft.com/playwright:v1.49.1-noble

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm rebuild better-sqlite3

COPY . .
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3080
ENV CLAIMER_DB_PATH=/app/data/claimer.db

EXPOSE 3080

CMD ["npm", "run", "start:all"]
