# Finanzplaner – schlankes Image ohne externe npm-Abhängigkeiten
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Europe/Berlin

# Zeitzonen kommen aus Nodes eingebauter ICU – kein tzdata-Paket nötig
RUN mkdir -p /data && chown node:node /data

WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node public ./public

# Startet als root, übergibt /data an den Benutzer "node" (bzw. PUID/PGID) und gibt dann die Root-Rechte ab.
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
