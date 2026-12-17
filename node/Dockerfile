# blokund · Blokun full node for exchanges.  Build from the repository root:
#   docker build -f node/Dockerfile -t blokund .
#   docker run -d --name blokund -v blokund-data:/data -p 127.0.0.1:8747:8747 blokund \
#     -rpcbind=0.0.0.0 -rpcallowip=172.16.0.0/12 -rpcuser=exchange -rpcpassword=<long random secret>
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /opt/blokun
COPY LICENSE ./
COPY src/core ./src/core
COPY src/transport ./src/transport
COPY src/vendor ./src/vendor
COPY miner/chain-bootstrap.mjs miner/cadeia-inicial.bin ./miner/
COPY node ./node
RUN rm -rf node/test node/sim && addgroup -S blokun && adduser -S -G blokun blokun && mkdir /data && chown blokun:blokun /data
USER blokun
VOLUME ["/data"]
EXPOSE 8747
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD wget -qO- http://127.0.0.1:8747/health || exit 1
ENTRYPOINT ["node", "node/blokund.mjs", "-datadir=/data", "-bootstrap=/opt/blokun/miner/cadeia-inicial.bin"]
