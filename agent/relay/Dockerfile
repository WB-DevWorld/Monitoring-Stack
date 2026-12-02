# The relay that lets the agent read one app environment's metrics on that environment's private network (see
# nginx.conf.tmpl). Built from the repository root. nginx 1.30.8 (stable) on Alpine, multi-arch index digest read on
# 2026-12-02. Runs as the image's unprivileged user nginx (uid 101); everything it writes goes to /tmp.
FROM nginx:1.30.8-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
COPY shared/config-lib.sh /etc/relay/config-lib.sh
COPY agent/relay/start.sh /etc/relay/start.sh
COPY agent/relay/nginx.conf.tmpl /etc/relay/nginx.conf.tmpl
USER 101:101
ENTRYPOINT ["/bin/sh", "/etc/relay/start.sh"]
CMD []
