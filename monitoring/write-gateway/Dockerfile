# The write gateway in front of Prometheus's remote-write endpoint (see nginx.conf.tmpl). Built from the repository
# root. nginx 1.30.8 (stable) on Alpine, multi-arch index digest read on 2026-12-02. Runs as the image's
# unprivileged user nginx (uid 101); everything it writes goes to /tmp.
FROM nginx:1.30.8-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
COPY shared/config-lib.sh /etc/write-gateway/config-lib.sh
COPY monitoring/write-gateway/start.sh /etc/write-gateway/start.sh
COPY monitoring/write-gateway/nginx.conf.tmpl /etc/write-gateway/nginx.conf.tmpl
USER 101:101
ENTRYPOINT ["/bin/sh", "/etc/write-gateway/start.sh"]
CMD []
