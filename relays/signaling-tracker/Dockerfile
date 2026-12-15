# Cynario — optional relay: a self-hostable WebSocket BitTorrent tracker.
#
# Trystero's default "torrent" strategy rendezvous-es peers by announcing to a
# WebSocket-speaking BitTorrent tracker (a handful of public trackers ship as
# the zero-infra default). This container is the same protocol, run on
# infrastructure you control — see docs-site guides/self-hosting/signaling-tracker.
#
# Pinned version for reproducibility. `bittorrent-tracker` is the exact
# package the WebTorrent/Trystero ecosystem itself is built on.
FROM node:20-alpine
RUN npm install -g bittorrent-tracker@11.2.3

EXPOSE 8000/tcp
EXPOSE 8000/udp

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8000/stats.json || exit 1

ENTRYPOINT ["bittorrent-tracker"]
# --ws is the one Trystero actually needs (browsers speak the WebSocket
# tracker protocol, not raw HTTP/UDP announce). --http stays on too: it's
# free, gives you /stats + /stats.json for verification, and costs nothing
# extra to run alongside.
CMD ["--ws", "--http", "--port", "8000", "--stats"]
